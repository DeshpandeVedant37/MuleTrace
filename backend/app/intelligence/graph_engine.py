"""Graph construction and network analytics (NetworkX)."""
from __future__ import annotations

from collections import Counter, defaultdict
from itertools import combinations

import networkx as nx

from .transaction_engine import Activity, Txn

SYNC_MINUTES = 30


def transfer_graph(txns: list[Txn], kinds: dict[str, str]) -> nx.DiGraph:
    """Accounts as nodes; one aggregated edge per ordered pair with settled value."""
    g = nx.DiGraph()
    for account, kind in kinds.items():
        g.add_node(account, kind=kind)
    for t in txns:
        if t.status != "Settled":
            continue
        if g.has_edge(t.sender, t.receiver):
            edge = g[t.sender][t.receiver]
            edge["amount"] += t.amount
            edge["txns"].append(t)
        else:
            g.add_edge(t.sender, t.receiver, amount=t.amount, txns=[t])
    return g


def shared_identifiers(links: list[tuple[str, str]]) -> dict[str, list[str]]:
    by_id: dict[str, set[str]] = defaultdict(set)
    for account, identifier in links:
        by_id[identifier].add(account)
    return {k: sorted(v) for k, v in by_id.items() if len(v) > 1}


def synchronised_pairs(acts: dict[str, Activity], kinds: dict[str, str]) -> dict[tuple[str, str], dict]:
    """Pairs of accounts paying the same non-merchant party within 30 minutes on 3+ days."""
    hits: dict[tuple[str, str], dict] = {}
    for party, act in acts.items():
        if kinds[party] == "merchant":
            continue
        days: dict[tuple[str, str], dict] = defaultdict(dict)
        for i, a in enumerate(act.inflow):
            for b in act.inflow[i + 1:]:
                if (b.ts - a.ts).total_seconds() > SYNC_MINUTES * 60:
                    break
                if a.sender != b.sender and kinds[a.sender] == kinds[b.sender] == "bank_account":
                    days[tuple(sorted((a.sender, b.sender)))].setdefault(a.ts.date(), (a.id, b.id))
        for pair, dates in days.items():
            entry = hits.setdefault(pair, dict(days=0, parties=[], txns=[]))
            entry["days"] += len(dates)
            entry["parties"].append(party)
            entry["txns"] += [x for ids in dates.values() for x in ids]
    return {p: e for p, e in hits.items() if e["days"] >= 3}


def parallel_paths(acts: dict[str, Activity], minimum: int = 3) -> dict[str, list[dict]]:
    """Accounts acting as one of 3+ parallel conduits between the same source and destination."""
    out: dict[str, list[dict]] = defaultdict(list)
    for destination, act in acts.items():
        for e in act.consolidations:
            if e["senders"] >= minimum:
                for account in e["via"]:
                    out[account].append(dict(source=e["source"], destination=destination, width=e["senders"], at=e["at"], txns=e["txns"]))
    return out


def common_counterparties(g: nx.DiGraph) -> dict[tuple[str, str], list[str]]:
    """Pairs sharing 2+ counterparties, ignoring merchants and any hub used by many accounts."""
    share: dict[tuple[str, str], list[str]] = defaultdict(list)
    for node, data in g.nodes(data=True):
        if data["kind"] == "merchant":
            continue
        around = sorted(n for n in set(g.pred[node]) | set(g.succ[node]) if g.nodes[n]["kind"] == "bank_account")
        if 2 <= len(around) <= 12:
            for pair in combinations(around, 2):
                share[pair].append(node)
    return {p: parties for p, parties in share.items() if len(parties) >= 2}


def association_graph(g: nx.DiGraph, shared: dict[str, list[str]]) -> nx.Graph:
    """Undirected account graph used for clustering; merchants would glue strangers together."""
    u = nx.Graph()
    u.add_nodes_from(n for n, d in g.nodes(data=True) if d["kind"] != "merchant")
    for a, b, d in g.edges(data=True):
        if a in u and b in u:
            weight = len(d["txns"]) + (u[a][b]["weight"] if u.has_edge(a, b) else 0)
            u.add_edge(a, b, weight=weight)
    for members in shared.values():
        for a, b in combinations(members, 2):
            u.add_edge(a, b, weight=3 + (u[a][b]["weight"] if u.has_edge(a, b) else 0))
    return u


def centrality(g: nx.DiGraph, u: nx.Graph) -> dict[str, dict[str, float]]:
    degree = nx.degree_centrality(g) if len(g) > 1 else {n: 0.0 for n in g}
    directed = g.subgraph(u.nodes)
    # Exact on prototype-sized graphs; sampled beyond that to stay responsive.
    sample = None if len(directed) <= 600 else 200
    between = nx.betweenness_centrality(directed, k=sample, seed=7)
    return {n: dict(degree=degree[n], betweenness=between.get(n, 0.0)) for n in g}


def communities(u: nx.Graph) -> dict[str, int]:
    if not u.number_of_edges():
        return {n: i for i, n in enumerate(u)}
    groups = nx.community.louvain_communities(u, weight="weight", seed=7)
    ordered = sorted(groups, key=lambda s: (-len(s), min(s)))
    return {n: i for i, group in enumerate(ordered) for n in group}


def structural_role(node: str, sub: nx.DiGraph) -> str:
    into, out = sub.in_degree(node), sub.out_degree(node)
    if not into and not out:
        return "Linked by identifier"
    if not into:
        return "Distribution point" if out >= 3 else "Entry account"
    if not out:
        return "Convergence point" if into >= 2 else "End account"
    if into >= 3 and into > out:
        return "Convergence point"
    if out >= 3 and out > into:
        return "Distribution point"
    return "Intermediary"


def risk_networks(g: nx.DiGraph, u: nx.Graph, scores: dict[str, float], threshold: float,
                  conduits: set[str] = frozenset(), min_size: int = 3) -> list[dict]:
    """Connected components of the association graph limited to accounts at or above threshold,
    plus Elevated accounts (25+) that are parallel conduits, since they complete the structure.

    External beneficiaries paid by two or more members are attached as context.
    """
    seeds = [n for n in u if (scores.get(n, 0) >= threshold or (n in conduits and scores.get(n, 0) >= 25)) and g.nodes[n]["kind"] == "bank_account"]
    result = []
    for component in nx.connected_components(u.subgraph(seeds)):
        if len(component) < min_size:
            continue
        members = set(component)
        counter = Counter(r for m in members for r in g.succ[m] if g.nodes[r]["kind"] == "beneficiary")
        for payee, hits in counter.items():
            value = sum(g[m][payee]["amount"] for m in members if g.has_edge(m, payee))
            received = sum(d["amount"] for _, _, d in g.in_edges(payee, data=True))
            if value >= 0.8 * received:  # the payee is essentially exclusive to this network
                members.add(payee)
        sub = g.subgraph(members)
        inside = [t for _, _, d in sub.edges(data=True) for t in d["txns"]]
        sources = {s for m in members for s in g.pred[m] if s not in members}
        inbound = sum(g[s][m]["amount"] for m in members for s in g.pred[m] if s not in members)
        stamps = [t.ts for t in inside]
        result.append(dict(
            members=sorted(members, key=lambda n: -scores.get(n, 0)), size=len(members),
            internal_value=round(sum(t.amount for t in inside), 2), inbound_value=round(inbound, 2),
            sources=len(sources), transfers=len(inside), density=round(nx.density(u.subgraph(members)), 3),
            peak_score=max(scores.get(n, 0) for n in members),
            mean_score=round(sum(scores.get(n, 0) for n in component) / len(component), 1),
            roles={n: structural_role(n, sub) for n in members},
            first=min(stamps, default=None), last=max(stamps, default=None), txns=[t.id for t in inside]))
    result.sort(key=lambda r: (-r["mean_score"] * r["size"], r["members"][0]))
    for i, r in enumerate(result, 1):
        r["id"] = f"N-{i:02d}"
    return result


def shortest_path(g: nx.DiGraph, u_all: nx.Graph, source: str, target: str) -> dict | None:
    """Prefer a directed money path; fall back to any observed association."""
    try:
        return dict(nodes=nx.shortest_path(g, source, target), directed=True)
    except nx.NetworkXNoPath:
        pass
    try:
        return dict(nodes=nx.shortest_path(u_all, source, target), directed=False)
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        return None


def layout(g: nx.Graph, nodes: list[str]) -> dict[str, tuple[float, float]]:
    """Deterministic starting positions so the same data always draws the same picture."""
    sub = nx.Graph(g.subgraph(nodes))
    if len(sub) == 0:
        return {}
    pos = nx.spring_layout(sub, seed=11, k=1.6 / max(len(sub), 1) ** 0.5, iterations=80)
    return {n: (round(float(x), 4), round(float(y), 4)) for n, (x, y) in pos.items()}
