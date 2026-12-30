"""Unified intelligence layer: loads the ledger, runs every engine, caches the result."""
from __future__ import annotations

import threading
import time
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from statistics import median

import networkx as nx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from . import alert_engine, anomaly_engine, graph_engine, risk_engine
from .settings import DetectionConfig
from .transaction_engine import Activity, Txn, build_activity

SYMBOL = {"INR": "₹", "USD": "$"}


@dataclass
class Analysis:
    config: DetectionConfig
    dataset: dict
    accounts: dict[str, m.Account]
    identifiers: dict[str, m.Identifier]
    links: list[tuple[str, str]]
    txns: list[Txn]
    txn_by_id: dict[str, Txn] = field(default_factory=dict)
    acts: dict[str, Activity] = field(default_factory=dict)
    graph: nx.DiGraph = field(default_factory=nx.DiGraph)
    assoc: nx.Graph = field(default_factory=nx.Graph)
    shared: dict[str, list[str]] = field(default_factory=dict)
    sync_pairs: dict = field(default_factory=dict)
    common: dict = field(default_factory=dict)
    centrality: dict = field(default_factory=dict)
    community: dict[str, int] = field(default_factory=dict)
    anomaly: dict = field(default_factory=dict)
    risk: dict[str, dict] = field(default_factory=dict)
    txn_risk: dict[str, dict] = field(default_factory=dict)
    networks: list[dict] = field(default_factory=list)
    networks_by_id: dict[str, dict] = field(default_factory=dict)
    network_of: dict[str, str] = field(default_factory=dict)
    ids_of: dict[str, list[str]] = field(default_factory=dict)
    data_as_of: datetime | None = None
    duration_ms: int = 0

    @property
    def kinds(self) -> dict[str, str]:
        return {a: x.kind for a, x in self.accounts.items()}

    def money(self, value: float) -> str:
        code = self.dataset.get("currency", "INR")
        return risk_engine.inr(value, SYMBOL.get(code, f"{code} "))

    def score(self, account: str) -> float:
        return self.risk[account]["score"] if account in self.risk else 0.0


def analyse(config: DetectionConfig, dataset: dict, accounts, identifiers, links, txns) -> Analysis:
    began = time.perf_counter()
    a = Analysis(config, dataset, accounts, identifiers, links, txns)
    kinds = a.kinds
    a.txn_by_id = {t.id: t for t in txns}
    a.data_as_of = max((t.ts for t in txns), default=None)
    for account, identifier in links:
        a.ids_of.setdefault(account, []).append(identifier)
    a.acts = build_activity(txns, kinds, config, {k: x.opened_at for k, x in accounts.items()})
    a.graph = graph_engine.transfer_graph(txns, kinds)
    a.shared = graph_engine.shared_identifiers(links)
    a.sync_pairs = graph_engine.synchronised_pairs(a.acts, kinds)
    a.common = graph_engine.common_counterparties(a.graph)
    a.assoc = graph_engine.association_graph(a.graph, a.shared)
    a.centrality = graph_engine.centrality(a.graph, a.assoc)
    a.community = graph_engine.communities(a.assoc)
    a.anomaly = anomaly_engine.detect(a.acts, kinds)

    conduits = graph_engine.parallel_paths(a.acts)
    structural = set(conduits) | {x for paths in conduits.values() for e in paths for x in (e["source"], e["destination"])}

    # Pass 1: behaviour and statistics. Pass 2: graph signals, which need pass 1 scores.
    first = {}
    for account, act in a.acts.items():
        last = act.all[-1].ts if act.all else None
        first[account] = risk_engine.behavioural_signals(act, config, a.money) + risk_engine.statistical_signals(
            a.anomaly.get(account), last, len(a.anomaly))
    base = {k: risk_engine.combine(v)["score"] for k, v in first.items()}
    banks = sorted(a.centrality[n]["betweenness"] for n in kinds if kinds[n] == "bank_account")
    labels = {i: x.kind for i, x in identifiers.items()}
    for account, act in a.acts.items():
        if kinds[account] != "bank_account":
            a.risk[account] = risk_engine.combine([])
            continue
        between = a.centrality[account]["betweenness"]
        pct = sum(v < between for v in banks) / max(len(banks), 1)
        a.risk[account] = risk_engine.combine(first[account] + risk_engine.graph_signals(
            account, act, a.shared, labels, a.sync_pairs, base, pct, between, a.money, conduits.get(account, [])))
    _score_payees(a)

    a.networks = graph_engine.risk_networks(a.graph, a.assoc, {k: v["score"] for k, v in a.risk.items()},
                                          config.network_threshold, structural)
    for network in a.networks:
        network["label"] = _describe(network, a)
        a.networks_by_id[network["id"]] = network
        for member in network["members"]:
            a.network_of[member] = network["id"]

    patterns: dict[str, list[str]] = defaultdict(list)
    for risk in a.risk.values():
        for s in risk["signals"]:
            if s["id"] in ("rapid_onward", "splitting", "consolidation", "synchronised", "fan_in"):
                for t in s["transactions"]:
                    if s["title"].lower() not in patterns[t]:
                        patterns[t].append(s["title"].lower())
    typical = {k: median([t.amount for t in act.outflow]) if act.outflow else 0 for k, act in a.acts.items()}
    for t in txns:
        a.txn_risk[t.id] = risk_engine.score_transaction(t, a.score(t.sender), a.score(t.receiver), patterns.get(t.id, []), typical[t.sender], a.money)
    a.duration_ms = round((time.perf_counter() - began) * 1000)
    return a


def _score_payees(a: Analysis) -> None:
    """Merchants and payees carry exposure only; behaviour rules do not apply to them."""
    for account, kind in a.kinds.items():
        if kind != "beneficiary":
            continue
        act = a.acts[account]
        total = sum(t.amount for t in act.inflow)
        flagged = [t for t in act.inflow if a.risk[t.sender]["score"] >= a.config.network_threshold]
        if total and flagged:
            share = sum(t.amount for t in flagged) / total
            senders = sorted({t.sender for t in flagged})
            signal = risk_engine._signal(
                "risk_exposure", share, f"{share:.0%} of the value received came from {len(senders)} flagged account{'s' if len(senders) > 1 else ''}.",
                flagged[-1].ts, [t.id for t in flagged], senders,
                facts=[["Flagged senders", str(len(senders))], ["Share of value", f"{share:.0%}"]],
                caveat="A payee does not choose who pays it. Only exposure is measured here.")
            a.risk[account] = risk_engine.combine([signal])


def _describe(network: dict, a: Analysis) -> str:
    """Name the network by the signals most of its bank accounts share."""
    banks = [m for m in network["members"] if a.accounts[m].kind == "bank_account"]
    share = lambda signal: sum(any(s["id"] == signal for s in a.risk[m]["signals"]) for m in banks) / len(banks)
    if share("rapid_onward") >= 0.7:
        return "Rapid onward movement"
    if share("synchronised") >= 0.5:
        return "Synchronised payments"
    if share("parallel_path") >= 0.5:
        return "Split and converge"
    if share("shared_identifier") >= 0.5:
        return "Shared identifiers"
    return "Connected activity"


# --------------------------------------------------------------- cached state
_lock = threading.RLock()
_current: Analysis | None = None


def get_setting(db: Session, key: str, default):
    row = db.get(m.Setting, key)
    return row.value if row else default


def put_setting(db: Session, key: str, value) -> None:
    db.merge(m.Setting(key=key, value=value))
    db.commit()


def refresh(db: Session) -> Analysis:
    global _current
    with _lock:
        db.expire_all()
        accounts = {x.id: x for x in db.scalars(select(m.Account).order_by(m.Account.id))}
        identifiers = {x.id: x for x in db.scalars(select(m.Identifier))}
        links = [(x.account_id, x.identifier_id) for x in db.scalars(select(m.AccountIdentifier))]
        txns = [Txn(x.id, x.sender_id, x.receiver_id, x.amount, x.timestamp, x.txn_type, x.status, x.narration)
                for x in db.scalars(select(m.Transaction).order_by(m.Transaction.timestamp, m.Transaction.id))]
        for row in [*accounts.values(), *identifiers.values()]:
            db.expunge(row)
        config = DetectionConfig(**get_setting(db, "detection", {}))
        dataset = get_setting(db, "dataset", {"name": "Empty", "currency": "INR", "notes": [], "synthetic": True})
        _current = analyse(config, dataset, accounts, identifiers, links, txns)
        alert_engine.sync(db, _current)
        return _current


def current(db: Session) -> Analysis:
    with _lock:
        return _current or refresh(db)
