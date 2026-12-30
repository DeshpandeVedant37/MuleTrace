"""Temporal multi-hop reconstruction of funds leaving one account.

What is known: each transfer, its amount and its time. What is NOT known: which
rupee inside a mixed account funded which later payment. The engine therefore keeps
two pools per downstream account - value that arrived along the trail, and all other
observed receipts - and reports for every onward transfer a range:

    minimum = amount the other pool could not have covered
    maximum = amount the trail pool could have covered
    estimate = pro-rata share of the mixed balance

and labels the relationship by how strong that link is.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta

from .transaction_engine import Txn

OBSERVED = "observed"
CONTINUATION = "continuation"
INFERRED = "inferred"
UNCERTAIN = "uncertain"

LABELS = {
    OBSERVED: ("Observed transaction", "Sent directly by the selected account. No attribution is involved."),
    CONTINUATION: ("Potential continuation of funds", "The sender had received little other money, so trail funds probably cover most of this transfer."),
    INFERRED: ("Inferred relationship", "Trail funds were mixed with other receipts. The link rests on timing and proportion."),
    UNCERTAIN: ("Uncertain attribution", "Most of this transfer could have come from other money, or it left long after the trail funds arrived."),
}


def reconstruct(txns: list[Txn], origin: str, depth: int = 4, start: datetime | None = None, end: datetime | None = None,
                min_amount: float = 0, hold_hours: int = 72, rapid_minutes: int = 60, split_min: int = 3) -> dict:
    window = sorted((t for t in txns if t.status == "Settled" and (not start or t.ts >= start) and (not end or t.ts <= end)),
                    key=lambda t: t.ts)
    hop: dict[str, int] = {origin: 0}
    traced: dict[str, float] = defaultdict(float)
    other: dict[str, float] = defaultdict(float)
    last_traced_in: dict[str, datetime] = {}
    edges, omitted = [], 0
    origin_in = [t for t in window if t.receiver == origin]

    for t in window:
        if t.sender == origin:
            estimate = low = high = t.amount
            kind = OBSERVED
        elif t.sender in hop and traced[t.sender] > 0:
            a, b = traced[t.sender], other[t.sender]
            pool = a + b
            high = min(t.amount, a)
            low = max(0.0, min(a, t.amount - b))
            estimate = min(t.amount, pool) * a / pool
            traced[t.sender] -= estimate
            other[t.sender] -= min(t.amount, pool) - estimate
            waited = (t.ts - last_traced_in[t.sender]).total_seconds() / 3600
            share, floor = estimate / t.amount, low / t.amount
            if waited > hold_hours or share < 0.3:
                kind = UNCERTAIN
            elif floor >= 0.75:
                kind = CONTINUATION
            else:
                kind = INFERRED
        else:
            other[t.receiver] += t.amount
            continue

        h = hop[t.sender] + 1
        follow = h <= depth and t.amount >= min_amount and estimate >= 0.05 * t.amount
        if not follow:
            omitted += h <= depth
            other[t.receiver] += t.amount
            continue
        delay = None
        if t.sender != origin:
            delay = (t.ts - last_traced_in[t.sender]).total_seconds() / 60
        elif prior := [x for x in origin_in if x.ts <= t.ts]:
            delay = (t.ts - prior[-1].ts).total_seconds() / 60
        edges.append(dict(txn=t, hop=h, kind=kind, estimate=round(estimate, 2), low=round(low, 2), high=round(high, 2),
                          delay_minutes=round(delay, 1) if delay is not None else None,
                          rapid=delay is not None and delay <= rapid_minutes, returns=t.receiver == origin))
        if t.receiver != origin:
            hop.setdefault(t.receiver, h)
            traced[t.receiver] += estimate
            other[t.receiver] += t.amount - estimate
            last_traced_in[t.receiver] = t.ts

    out_nodes = {e["txn"].sender for e in edges}
    nodes = []
    for account, level in hop.items():
        into = [e for e in edges if e["txn"].receiver == account]
        out = [e for e in edges if e["txn"].sender == account]
        if account != origin and not into:
            continue
        received = sum(e["estimate"] for e in into)
        nodes.append(dict(
            id=account, hop=level, role="origin" if account == origin else "intermediate" if account in out_nodes else "destination",
            in_amount=round(sum(e["txn"].amount for e in into), 2), out_amount=round(sum(e["txn"].amount for e in out), 2),
            traced_in=round(received, 2), resting=round(max(0.0, traced[account]), 2) if account != origin else 0.0))

    first_hop = [e for e in edges if e["hop"] == 1 and e["txn"].sender == origin]
    return dict(origin=origin, nodes=nodes, edges=edges, omitted=omitted,
                splits=_splits(edges, split_min), consolidations=_consolidations(edges),
                origin_inflow=dict(count=len(origin_in), amount=round(sum(t.amount for t in origin_in), 2),
                                   transactions=[t.id for t in origin_in]),
                summary=dict(hops=max((e["hop"] for e in edges), default=0), accounts=len(nodes), transfers=len(edges),
                             origin_outflow=round(sum(e["txn"].amount for e in first_hop), 2),
                             total_moved=round(sum(e["txn"].amount for e in edges), 2),
                             rapid=sum(e["rapid"] for e in edges),
                             kinds={k: sum(e["kind"] == k for e in edges) for k in LABELS}))


def _splits(edges: list[dict], minimum: int) -> list[dict]:
    events, by_sender = [], defaultdict(list)
    for e in edges:
        by_sender[e["txn"].sender].append(e)
    for sender, items in by_sender.items():
        i = 0
        while i < len(items):
            group = [e for e in items[i:] if e["txn"].ts <= items[i]["txn"].ts + timedelta(hours=6)]
            parties = {e["txn"].receiver for e in group}
            if len(parties) >= minimum:
                events.append(dict(account=sender, parties=sorted(parties), amount=round(sum(e["txn"].amount for e in group), 2),
                                   at=group[0]["txn"].ts, transactions=[e["txn"].id for e in group]))
                i += len(group)
            else:
                i += 1
    return sorted(events, key=lambda e: e["at"])


def _consolidations(edges: list[dict]) -> list[dict]:
    events, by_receiver = [], defaultdict(list)
    for e in edges:
        by_receiver[e["txn"].receiver].append(e)
    for receiver, items in by_receiver.items():
        i = 0
        while i < len(items):
            group = [e for e in items[i:] if e["txn"].ts <= items[i]["txn"].ts + timedelta(hours=24)]
            parties = {e["txn"].sender for e in group}
            if len(parties) >= 2:
                events.append(dict(account=receiver, parties=sorted(parties), amount=round(sum(e["txn"].amount for e in group), 2),
                                   at=group[-1]["txn"].ts, transactions=[e["txn"].id for e in group]))
                i += len(group)
            else:
                i += 1
    return sorted(events, key=lambda e: e["at"])
