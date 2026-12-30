"""Graph and money-trail endpoints."""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time
from typing import Literal

import networkx as nx
from fastapi import APIRouter, Depends, HTTPException, Query

from .. import serializers as ser
from ..config import iso
from ..intelligence import graph_engine, money_trail_engine
from ..intelligence.pipeline import Analysis
from ..security import current_user
from .deps import analysis, known_account

router = APIRouter(prefix="/api", tags=["network"], dependencies=[Depends(current_user)])


def _payload(a: Analysis, accounts: set[str], core: set[str] | None = None) -> dict:
    """Serialise the observed relationships among a set of accounts.

    With `core`, relationships between two context accounts are left out: they are
    unrelated to the network under review and would only obscure it.
    """
    relevant = lambda x, y: core is None or x in core or y in core
    nodes, edges = [], []
    for x in sorted(accounts):
        acc = a.accounts[x]
        around = set(a.graph.pred[x]) | set(a.graph.succ[x])
        nodes.append(dict(**ser.party(a, x), community=a.community.get(x), hidden_neighbours=len(around - accounts),
                          betweenness=round(a.centrality[x]["betweenness"], 5), synthetic=acc.is_synthetic,
                          role=a.networks_by_id[a.network_of[x]]["roles"][x] if x in a.network_of else None))
    for s, t, d in a.graph.subgraph(accounts).edges(data=True):
        if not relevant(s, t):
            continue
        repeated = a.accounts[t].kind == "beneficiary" and len(d["txns"]) >= 3
        edges.append(dict(id=f"{s}>{t}", source=s, target=t, relation="repeated_beneficiary" if repeated else "transfer",
                          txns=[dict(id=x.id, ts=iso(x.ts), amount=x.amount, type=x.type, score=a.txn_risk[x.id]["score"]) for x in d["txns"]]))
    for identifier, users in a.shared.items():
        present = [u for u in users if u in accounts]
        if len(present) < 2:
            continue
        i = a.identifiers[identifier]
        nodes.append(dict(id=i.id, name=i.label, kind=i.kind, type="Shared device" if i.kind == "device" else "Shared phone", score=0, band="Low",
                          network=None, community=None, hidden_neighbours=len(users) - len(present), betweenness=0, synthetic=i.is_synthetic, role=None))
        edges += [dict(id=f"{u}~{i.id}", source=u, target=i.id, relation=f"shared_{i.kind}", txns=[]) for u in present]
    for (x, y), info in a.sync_pairs.items():
        if x in accounts and y in accounts and relevant(x, y):
            edges.append(dict(id=f"{x}={y}", source=x, target=y, relation="synchronised", txns=[], detail=f"Paid the same receiver within 30 minutes on {info['days']} days"))
    for (x, y), parties in a.common.items():
        if x in accounts and y in accounts and relevant(x, y):
            names = ", ".join(a.accounts[p].holder_name for p in parties[:3])
            edges.append(dict(id=f"{x}+{y}", source=x, target=y, relation="common_counterparty", txns=[], detail=f"{len(parties)} counterparties in common: {names}"))
    layout_graph = nx.Graph([(e["source"], e["target"]) for e in edges])
    layout_graph.add_nodes_from(n["id"] for n in nodes)
    pos = graph_engine.layout(layout_graph, [n["id"] for n in nodes])
    for n in nodes:
        n["x"], n["y"] = pos[n["id"]]
    return dict(nodes=nodes, edges=edges)


def _neighbourhood(a: Analysis, centre: str, depth: int) -> set[str]:
    """Breadth-first over money and identifiers, not walking through merchants or very busy hubs."""
    seen, frontier = {centre}, {centre}
    for _ in range(depth):
        reached: set[str] = set()
        for x in frontier:
            around = set(a.graph.pred[x]) | set(a.graph.succ[x])
            if x != centre and (a.accounts[x].kind == "merchant" or len(around) > 20):
                continue
            reached |= around | {u for i in a.ids_of.get(x, []) for u in a.shared.get(i, [])}
        frontier = reached - seen
        seen |= frontier
    return seen


@router.get("/graph")
def graph(scope: str = Query("risk", max_length=80), depth: int = Query(1, ge=1, le=3), sources: bool = True, a: Analysis = Depends(analysis)):
    kind, _, ref = scope.partition(":")
    if kind == "all":
        ids = {x for x in a.accounts if a.graph.degree(x)}
    elif kind == "risk":
        ids = {x for n in a.networks for x in n["members"]}
    elif kind == "network":
        if ref not in a.networks_by_id:
            raise HTTPException(404, f"Network {ref} no longer exists. It may have changed after recalculation.")
        ids = set(a.networks_by_id[ref]["members"])
    elif kind == "account":
        ids = _neighbourhood(a, known_account(a, ref), depth)
    elif kind == "identifier":
        ids = {x for x, owned in a.ids_of.items() if ref in owned}
        if not ids:
            raise HTTPException(404, "That identifier is not linked to any account.")
    else:
        raise HTTPException(422, "Unknown graph scope.")
    core = set(ids) if kind in ("risk", "network") else None
    if sources and core:
        ids |= {s for x in list(ids) for s in a.graph.pred[x]}
    result = _payload(a, ids, core)
    if kind == "network":
        result["network"] = ser.network(a, a.networks_by_id[ref], with_members=True)
    return result


@router.get("/graph/path")
def path(source: str, target: str, a: Analysis = Depends(analysis)):
    known_account(a, source), known_account(a, target)
    if source == target:
        raise HTTPException(422, "Choose two different accounts.")
    linked = nx.Graph(a.graph.to_undirected(as_view=True))
    for members in a.shared.values():
        nx.add_star(linked, members)
    found = graph_engine.shortest_path(a.graph, linked, source, target)
    if found is None:
        return dict(found=False, nodes=[], edges=[], path=[], directed=False)
    return dict(found=True, path=[ser.party(a, x) for x in found["nodes"]], directed=found["directed"], **_payload(a, set(found["nodes"])))


@router.get("/networks")
def networks(a: Analysis = Depends(analysis)):
    sizes: dict[int, int] = defaultdict(int)
    for c in a.community.values():
        sizes[c] += 1
    return dict(items=[ser.network(a, n, with_members=True) for n in a.networks],
                stats=dict(components=nx.number_connected_components(a.assoc) if len(a.assoc) else 0, communities=sum(s >= 3 for s in sizes.values()),
                           density=round(nx.density(a.graph), 5), nodes=a.graph.number_of_nodes(), edges=a.graph.number_of_edges()))


# -------------------------------------------------------------------- trails
@router.get("/trails/origins")
def origins(a: Analysis = Depends(analysis)):
    """Starting points worth reconstructing, each with the reason it is suggested."""
    picks: dict[str, str] = {}
    for n in a.networks:
        members = set(n["members"])
        splitters = [x for x in n["members"] if a.acts[x].splits]
        if splitters:
            best = max(splitters, key=lambda x: (sum(e["amount"] for e in a.acts[x].splits), x))
            picks.setdefault(best, f"Splits funds inside {n['id']}")
        feeds = [(a.graph[s][x]["amount"], s) for x in n["members"] for s in a.graph.pred[x] if s not in members]
        if feeds:
            picks.setdefault(max(feeds)[1], f"Largest outside payer into {n['id']}")
    for x, act in sorted(a.acts.items(), key=lambda kv: -a.score(kv[0])):
        if act.splits and len(picks) < 10:
            picks.setdefault(x, "Splits recently received funds")
    return [dict(**ser.party(a, x), reason=reason) for x, reason in picks.items()]


@router.get("/trails")
def trail(origin: str, depth: int = Query(4, ge=1, le=8), date_from: date | None = None, date_to: date | None = None,
          min_amount: float = Query(0, ge=0), hold_hours: int = Query(72, ge=1, le=720), a: Analysis = Depends(analysis)):
    known_account(a, origin)
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "The start date is after the end date.")
    result = money_trail_engine.reconstruct(
        a.txns, origin, depth, datetime.combine(date_from, time.min) if date_from else None, datetime.combine(date_to, time.max) if date_to else None,
        min_amount, hold_hours, a.config.rapid_window_minutes, a.config.split_min_receivers)
    return serialise_trail(a, result)


def serialise_trail(a: Analysis, r: dict) -> dict:
    event = lambda e: {**e, "at": iso(e["at"]), "account": ser.party(a, e["account"]), "parties": [ser.party(a, p) for p in e["parties"]]}
    return dict(
        origin=ser.party(a, r["origin"]), nodes=[{**ser.party(a, n["id"]), **n} for n in r["nodes"]],
        edges=[{**{k: v for k, v in e.items() if k != "txn"}, "id": e["txn"].id, "source": e["txn"].sender, "target": e["txn"].receiver,
                "amount": e["txn"].amount, "timestamp": iso(e["txn"].ts), "type": e["txn"].type} for e in r["edges"]],
        splits=[event(e) for e in r["splits"]], consolidations=[event(e) for e in r["consolidations"]], summary=r["summary"],
        origin_inflow=r["origin_inflow"], omitted=r["omitted"],
        labels={k: dict(title=v[0], description=v[1]) for k, v in money_trail_engine.LABELS.items()},
        limitation="Transfers are observed facts. How funds inside a mixed account relate to later payments is an estimate, and opening balances are not in the data.")
