"""Transaction processing: behavioural features and rule-based pattern events.

Only settled transactions are analysed. Every event keeps the transaction ids that
produced it, so that any downstream score can be traced back to the ledger.
"""
from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from statistics import median

from .settings import DetectionConfig

HOUR = timedelta(hours=1)
DAY = timedelta(days=1)


@dataclass
class Txn:
    id: str
    sender: str
    receiver: str
    amount: float
    ts: datetime
    type: str
    status: str
    narration: str = ""


@dataclass
class Activity:
    """One account's settled activity with derived features and pattern events."""

    account_id: str
    inflow: list[Txn] = field(default_factory=list)
    outflow: list[Txn] = field(default_factory=list)
    features: dict[str, float] = field(default_factory=dict)
    rapid: list[dict] = field(default_factory=list)
    fan_in: dict | None = None
    splits: list[dict] = field(default_factory=list)
    consolidations: list[dict] = field(default_factory=list)
    dormant: dict | None = None
    surge: dict | None = None
    repeated: list[dict] = field(default_factory=list)

    @property
    def all(self) -> list[Txn]:
        return sorted(self.inflow + self.outflow, key=lambda t: t.ts)


def build_activity(txns: list[Txn], kinds: dict[str, str], cfg: DetectionConfig,
                   opened: dict[str, datetime | None] | None = None) -> dict[str, Activity]:
    acts = {a: Activity(a) for a in kinds}
    settled = sorted((t for t in txns if t.status == "Settled"), key=lambda t: t.ts)
    if not settled:
        return acts
    for t in settled:
        acts[t.sender].outflow.append(t)
        acts[t.receiver].inflow.append(t)
    window_start = settled[0].ts
    for act in acts.values():
        # Pattern rules describe bank accounts. Merchants and registered payees
        # collect from many payers by design, so the rules do not apply to them.
        if kinds[act.account_id] == "bank_account":
            act.rapid = _rapid(act, cfg)
            act.fan_in = _fan_in(act, kinds, cfg)
            act.splits = _splits(act, cfg)
            act.dormant = _dormant(act, max(window_start, (opened or {}).get(act.account_id) or window_start), cfg)
            act.surge = _surge(act, window_start, settled[-1].ts)
            act.repeated = _repeated(act, kinds)
        act.features = _features(act)
    for act in acts.values():
        if kinds[act.account_id] != "merchant":
            act.consolidations = _consolidations(act, acts, cfg)
    return acts


def _between(items: list[Txn], start: datetime, end: datetime) -> list[Txn]:
    lo = bisect_left(items, start, key=lambda t: t.ts)
    hi = bisect_right(items, end, key=lambda t: t.ts)
    return items[lo:hi]


def _rapid(act: Activity, cfg: DetectionConfig) -> list[dict]:
    """Receipts of which >=60% left again inside the window.

    Outgoing value is consumed once, so one payment cannot explain two receipts.
    """
    remaining = {t.id: t.amount for t in act.outflow}
    events = []
    for inc in act.inflow:
        if inc.amount < 2000:
            continue
        used, matched = [], 0.0
        for out in _between(act.outflow, inc.ts, inc.ts + timedelta(minutes=cfg.rapid_window_minutes)):
            take = min(remaining[out.id], inc.amount - matched)
            if take > 0:
                used.append((out, take))
                matched += take
        if matched >= 0.6 * inc.amount:
            for out, take in used:
                remaining[out.id] -= take
            events.append(dict(
                incoming=inc.id, outgoing=[o.id for o, _ in used], amount=inc.amount, matched=round(matched, 2),
                share=matched / inc.amount, minutes=(used[0][0].ts - inc.ts).total_seconds() / 60, at=used[-1][0].ts))
    return events


def _fan_in(act: Activity, kinds: dict[str, str], cfg: DetectionConfig) -> dict | None:
    first_seen: dict[str, datetime] = {}
    for t in act.inflow:
        first_seen.setdefault(t.sender, t.ts)
    best = None
    for i, start in enumerate(act.inflow):
        fresh: dict[str, Txn] = {}
        for t in act.inflow[i:]:
            if t.ts > start.ts + DAY:
                break
            if kinds[t.sender] == "bank_account" and first_seen[t.sender] >= start.ts:
                fresh.setdefault(t.sender, t)
        if len(fresh) >= cfg.fan_in_min_senders and (best is None or len(fresh) > best["senders"]):
            hits = list(fresh.values())
            best = dict(senders=len(fresh), amount=sum(t.amount for t in hits), start=start.ts, at=hits[-1].ts,
                        txns=[t.id for t in hits])
    return best


def _splits(act: Activity, cfg: DetectionConfig) -> list[dict]:
    events, i = [], 0
    while i < len(act.outflow):
        first = act.outflow[i]
        group = _between(act.outflow, first.ts, first.ts + 6 * HOUR)
        receivers = {t.receiver for t in group}
        funding = _between(act.inflow, first.ts - DAY, first.ts)
        funded, total = sum(t.amount for t in funding), sum(t.amount for t in group)
        if len(receivers) >= cfg.split_min_receivers and funded >= 10000 and total >= 0.6 * funded:
            events.append(dict(receivers=len(receivers), amount=total, funded=funded, at=group[-1].ts, start=first.ts,
                               txns=[t.id for t in funding + group]))
            i += len(group)
        else:
            i += 1
    return events


def _consolidations(act: Activity, acts: dict[str, Activity], cfg: DetectionConfig) -> list[dict]:
    """Several senders converge here after being funded by one common account.

    A sender qualifies only if it passed on at least half of what the common
    source gave it, which excludes e.g. colleagues paying the same person.
    """
    events, i = [], 0
    while i < len(act.inflow):
        first = act.inflow[i]
        group = _between(act.inflow, first.ts, first.ts + DAY)
        sources: dict[str, dict[str, tuple[Txn, Txn]]] = defaultdict(dict)
        for t in group:
            for up in _between(acts[t.sender].inflow, t.ts - 3 * DAY, t.ts):
                if up.sender != act.account_id and t.amount >= 0.5 * up.amount and up.amount >= 2000:
                    sources[up.sender].setdefault(t.sender, (up, t))
        if sources:
            source, paths = max(sources.items(), key=lambda kv: (len(kv[1]), kv[0]))
            if len(paths) >= cfg.consolidation_min_senders:
                hits = [t for _, t in paths.values()]
                events.append(dict(senders=len(paths), source=source, via=sorted(paths), amount=sum(t.amount for t in hits),
                                   at=max(t.ts for t in hits), txns=[x.id for pair in paths.values() for x in pair]))
                i += len(group)
                continue
        i += 1
    return events


def _dormant(act: Activity, window_start: datetime, cfg: DetectionConfig) -> dict | None:
    items = act.all
    previous = window_start
    for i, t in enumerate(items):
        gap = (t.ts - previous).days
        if gap >= cfg.dormancy_days:
            burst = [x for x in items[i:] if x.ts <= t.ts + 7 * DAY]
            if len(burst) >= 4:
                return dict(days=gap, burst=len(burst), amount=sum(x.amount for x in burst), restart=t.ts,
                            at=burst[-1].ts, txns=[x.id for x in burst], had_history=i > 0)
        previous = t.ts
    return None


def _surge(act: Activity, start: datetime, end: datetime) -> dict | None:
    if len(act.inflow) < 4:
        return None
    best: list[Txn] = []
    for t in act.inflow:
        group = _between(act.inflow, t.ts, t.ts + 3 * DAY)
        if len(group) > len(best):
            best = group
    periods = max((end - start).days / 3 - 1, 1)
    baseline = (len(act.inflow) - len(best)) / periods
    ratio = len(best) / max(baseline, 0.25)
    if len(best) >= 4 and ratio >= 6:
        return dict(count=len(best), baseline=baseline, ratio=ratio, at=best[-1].ts, start=best[0].ts,
                    amount=sum(t.amount for t in best), txns=[t.id for t in best])
    return None


def _repeated(act: Activity, kinds: dict[str, str]) -> list[dict]:
    """Same counterparty, same direction, five or more times within 30 days."""
    out = []
    for direction, items in (("to", act.outflow), ("from", act.inflow)):
        by_party: dict[str, list[Txn]] = defaultdict(list)
        for t in items:
            other = t.receiver if direction == "to" else t.sender
            if kinds[other] != "merchant":
                by_party[other].append(t)
        for party, group in by_party.items():
            best = max((_between(group, t.ts, t.ts + 30 * DAY) for t in group), key=len)
            if len(best) >= 4:
                out.append(dict(party=party, direction=direction, count=len(best), amount=sum(t.amount for t in best),
                                at=best[-1].ts, txns=[t.id for t in best]))
    return sorted(out, key=lambda e: -e["count"])


def is_night(ts: datetime) -> bool:
    return ts.hour >= 23 or ts.hour < 5


def _features(act: Activity) -> dict[str, float]:
    items = act.all
    total_in, total_out = sum(t.amount for t in act.inflow), sum(t.amount for t in act.outflow)
    per_day = Counter(t.ts.date() for t in items)
    value_day: dict = defaultdict(float)
    for t in items:
        value_day[t.ts.date()] += t.amount
    return dict(
        in_count=len(act.inflow), out_count=len(act.outflow), in_amount=round(total_in, 2), out_amount=round(total_out, 2),
        unique_senders=len({t.sender for t in act.inflow}), unique_receivers=len({t.receiver for t in act.outflow}),
        pass_through=total_out / total_in if total_in else 0.0,
        night_share=sum(is_night(t.ts) for t in items) / len(items) if items else 0.0,
        peak_day_count=max(per_day.values(), default=0), peak_day_value=max(value_day.values(), default=0.0),
        median_amount=median([t.amount for t in items]) if items else 0.0,
        rapid_events=len(act.rapid),
        rapid_value_share=min(1.0, sum(e["matched"] for e in act.rapid) / total_in) if total_in else 0.0,
        active_days=len(per_day))
