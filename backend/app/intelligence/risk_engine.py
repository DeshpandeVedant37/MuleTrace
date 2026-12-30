"""Transparent weighted risk scoring.

score = min(55, rules) + min(15, statistical) + min(30, graph)
Each signal contributes weight x strength, with strength in [0, 1]. The score orders
accounts for human review; it is NOT a probability of criminal conduct.
"""
from __future__ import annotations

from .settings import DetectionConfig, band
from .transaction_engine import Activity, Txn, is_night

CAPS = {"rule": 55, "statistical": 15, "graph": 30}
CATEGORY_LABEL = {"rule": "Rule-based detection", "statistical": "Statistical anomaly", "graph": "Graph-derived indicator"}

SIGNALS: dict[str, tuple[str, str, int]] = {
    # id: (category, title, weight)
    "rapid_onward": ("rule", "Rapid onward transfers", 18),
    "fan_in": ("rule", "Many first-time senders", 12),
    "splitting": ("rule", "Splitting across receivers", 12),
    "consolidation": ("rule", "Consolidation from a common source", 14),
    "dormant_active": ("rule", "Dormant account became active", 9),
    "inflow_surge": ("rule", "Surge in incoming transfers", 8),
    "pass_through": ("rule", "Incoming value passed through", 8),
    "night_activity": ("rule", "Activity at unusual hours", 6),
    "repeated_party": ("rule", "Repeated counterparty", 6),
    "isolation_forest": ("statistical", "Unusual behaviour profile (Isolation Forest)", 10),
    "peak_value": ("statistical", "Peak-day value far above peers", 5),
    "shared_identifier": ("graph", "Shared device or phone", 10),
    "synchronised": ("graph", "Synchronised payments with other accounts", 11),
    "parallel_path": ("graph", "One of several parallel conduits", 13),
    "risk_exposure": ("graph", "Value exchanged with flagged accounts", 8),
    "bridge": ("graph", "Bridge position in the network", 5),
}


def clamp(x: float) -> float:
    return max(0.0, min(1.0, x))


def inr(value: float, symbol: str = "₹") -> str:
    """Indian digit grouping: 12,34,567."""
    whole = str(int(round(abs(value))))
    if symbol != "₹":
        return f"{symbol}{int(round(value)):,}"
    head, tail = whole[:-3], whole[-3:]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ("-" if value < 0 else "") + symbol + ",".join(groups + [tail])


def _signal(id_: str, strength: float, detail: str, at=None, txns=(), accounts=(), facts=None, caveat="") -> dict:
    category, title, weight = SIGNALS[id_]
    strength = clamp(strength)
    return dict(id=id_, category=category, category_label=CATEGORY_LABEL[category], title=title, weight=weight,
                strength=round(strength, 3), points=round(weight * strength, 1), detail=detail, at=at,
                transactions=list(dict.fromkeys(txns)), accounts=list(dict.fromkeys(accounts)), facts=facts or [], caveat=caveat)


def behavioural_signals(act: Activity, cfg: DetectionConfig, money) -> list[dict]:
    f, out = act.features, []
    if act.rapid:
        n, share = len(act.rapid), f["rapid_value_share"]
        fastest = min(e["minutes"] for e in act.rapid)
        out.append(_signal(
            "rapid_onward", 0.5 * min(1, n / 3) + 0.5 * share,
            f"{n} receipt{'s' if n > 1 else ''} had at least 60% of the value sent on within {cfg.rapid_window_minutes} minutes; "
            f"the quickest took {fastest:.0f} minutes. This covers {share:.0%} of all incoming value.",
            max(e["at"] for e in act.rapid), [t for e in act.rapid for t in [e["incoming"], *e["outgoing"]]],
            facts=[["Rapid events", str(n)], ["Fastest onward transfer", f"{fastest:.0f} min"], ["Share of inflow", f"{share:.0%}"]],
            caveat="Bill payments made straight after a salary credit can look the same."))
    if act.fan_in:
        e = act.fan_in
        out.append(_signal(
            "fan_in", 0.35 + (e["senders"] - cfg.fan_in_min_senders) / 8,
            f"{e['senders']} accounts with no earlier payments to this account sent {money(e['amount'])} within 24 hours.",
            e["at"], e["txns"], facts=[["First-time senders", str(e["senders"])], ["Value", money(e["amount"])]],
            caveat="Event collections, savings circles and new businesses also show this pattern."))
    if act.splits:
        top = max(act.splits, key=lambda e: e["receivers"])
        n = len(act.splits)
        out.append(_signal(
            "splitting", 0.3 + 0.07 * top["receivers"] + 0.12 * (n - 1),
            f"Recently received funds were divided across up to {top['receivers']} receivers within 6 hours, on {n} occasion{'s' if n > 1 else ''}. "
            f"The largest split moved {money(max(e['amount'] for e in act.splits))}.",
            max(e["at"] for e in act.splits), [t for e in act.splits for t in e["txns"]],
            facts=[["Split events", str(n)], ["Most receivers", str(top["receivers"])]],
            caveat="Payroll and supplier runs also divide funds."))
    if act.consolidations:
        top = max(act.consolidations, key=lambda e: e["senders"])
        n = len(act.consolidations)
        out.append(_signal(
            "consolidation", 0.3 + 0.12 * top["senders"] + 0.12 * (n - 1),
            f"{top['senders']} senders paid into this account within 24 hours after each was funded by the same upstream account, on {n} occasion{'s' if n > 1 else ''}.",
            max(e["at"] for e in act.consolidations), [t for e in act.consolidations for t in e["txns"]],
            [e["source"] for e in act.consolidations],
            facts=[["Convergence events", str(n)], ["Most converging senders", str(top["senders"])]],
            caveat="The upstream link is a timing and amount match, not proof that the same money returned."))
    if act.dormant:
        e = act.dormant
        out.append(_signal(
            "dormant_active", 0.4 + (e["days"] - cfg.dormancy_days) / 80 + min(e["burst"], 12) / 40,
            f"No activity was observed for {e['days']} days, then {e['burst']} transfers worth {money(e['amount'])} followed within a week.",
            e["at"], e["txns"], facts=[["Quiet period", f"{e['days']} days"], ["Transfers in first week", str(e["burst"])]],
            caveat="" if e["had_history"] else "The quiet period is measured from the start of the available data."))
    if act.surge:
        e = act.surge
        out.append(_signal(
            "inflow_surge", 0.3 + e["count"] / 20,
            f"{e['count']} incoming transfers arrived within 72 hours, against a usual {e['baseline']:.1f} per 72 hours.",
            e["at"], e["txns"], facts=[["Peak 72 hours", str(e["count"])], ["Usual 72 hours", f"{e['baseline']:.1f}"]],
            caveat="Seasonal trade can cause a legitimate surge."))
    ratio = f["pass_through"]
    if f["in_count"] >= 2 and f["in_amount"] >= 30000 and 0.8 <= ratio <= 1.08:
        out.append(_signal(
            "pass_through", 1 - abs(0.96 - ratio) / 0.2,
            f"{ratio:.0%} of incoming value has left the account, so little is retained ({money(f['in_amount'])} in, {money(f['out_amount'])} out).",
            act.outflow[-1].ts, facts=[["Out / in ratio", f"{ratio:.0%}"]],
            caveat="Opening balances are not part of the data."))
    items = act.all
    if len(items) >= 5 and f["night_share"] >= 0.3:
        night = [t for t in items if is_night(t.ts)]
        out.append(_signal(
            "night_activity", 0.3 + f["night_share"] * 0.7, f"{len(night)} of {len(items)} transfers took place between 23:00 and 05:00.",
            night[-1].ts, [t.id for t in night], facts=[["Night share", f"{f['night_share']:.0%}"]],
            caveat="Shift workers and travellers routinely transact at night."))
    if act.repeated:
        top = act.repeated[0]
        out.append(_signal(
            "repeated_party", 0.3 + top["count"] / 15,
            f"{top['count']} transfers {top['direction']} the same counterparty within 30 days, worth {money(top['amount'])}.",
            top["at"], top["txns"], [top["party"]], facts=[["Transfers in 30 days", str(top["count"])]],
            caveat="Regular support for family or suppliers is common."))
    return out


def statistical_signals(result: dict | None, at, population: int) -> list[dict]:
    if not result:
        return []
    out = []
    if result["percentile"] >= 0.85:
        drivers = ", ".join(d["feature"] for d in result["drivers"])
        out.append(_signal(
            "isolation_forest", 0.3 + 0.7 * (result["percentile"] - 0.85) / 0.15,
            f"An Isolation Forest ranks this behaviour as more unusual than {result['percentile']:.0%} of {population} comparable accounts. Largest deviations: {drivers}.",
            at, facts=[[d["feature"].capitalize(), f"{d['z']:+.1f} robust z"] for d in result["drivers"]],
            caveat="This is relative: the model always ranks some accounts as most unusual, even in a clean population."))
    if result["peak_value_z"] >= 2.5:
        out.append(_signal(
            "peak_value", 0.4 + (result["peak_value_z"] - 2.5) / 4,
            f"The busiest day moved value {result['peak_value_z']:.1f} robust deviations above the typical account.",
            at, facts=[["Robust z-score", f"{result['peak_value_z']:.1f}"]],
            caveat="One-off purchases such as property can cause this."))
    return out


def graph_signals(account: str, act: Activity, shared: dict[str, list[str]], labels: dict[str, str], sync: dict, base: dict[str, float],
                  bridge_pct: float, betweenness: float, money, paths: list[dict] = ()) -> list[dict]:
    out, last = [], act.all[-1].ts if act.all else None
    mine = {k: v for k, v in shared.items() if account in v}
    if mine:
        others = sorted({a for v in mine.values() for a in v if a != account})
        out.append(_signal(
            "shared_identifier", 0.25 + 0.2 * len(others),
            f"Uses the same {' and '.join(labels[i] for i in mine)} as {len(others)} other account{'s' if len(others) > 1 else ''}.",
            last, accounts=others, facts=[["Accounts sharing", str(len(others))], ["Identifiers shared", str(len(mine))]],
            caveat="Families and small businesses often share devices."))
    partners = {p[0] if p[1] == account else p[1]: e for p, e in sync.items() if account in p}
    if partners:
        days = max(e["days"] for e in partners.values())
        out.append(_signal(
            "synchronised", 0.3 + 0.12 * len(partners) + 0.04 * days,
            f"Paid the same receiver within 30 minutes of {len(partners)} other account{'s' if len(partners) > 1 else ''}, on up to {days} separate days.",
            last, [t for e in partners.values() for t in e["txns"]], partners,
            facts=[["Synchronised accounts", str(len(partners))], ["Days repeated", str(days)]],
            caveat="Shared due dates can align payments."))
    if paths:
        top = max(paths, key=lambda e: e["width"])
        mine_txns = {t.id for t in act.all}
        out.append(_signal(
            "parallel_path", 0.4 + 0.1 * top["width"] + 0.05 * (len(paths) - 1),
            f"One of {top['width']} accounts that each took funds from the same source and passed them to the same destination, on {len(paths)} occasion{'s' if len(paths) > 1 else ''}.",
            max(e["at"] for e in paths), [t for e in paths for t in e["txns"] if t in mine_txns], [x for e in paths for x in (e["source"], e["destination"])],
            facts=[["Parallel conduits", str(top["width"])], ["Occasions", str(len(paths))]],
            caveat="Staff paid by one employer who all use one service can form a similar shape."))
    items = act.all
    value = sum(t.amount for t in items)
    flagged = [(t, t.receiver if t.sender == account else t.sender) for t in items]
    flagged = [(t, o) for t, o in flagged if base.get(o, 0) >= 35]
    if flagged and value:
        share = sum(t.amount for t, _ in flagged) / value
        parties = {o for _, o in flagged}
        if share >= 0.1:
            only_out = all(t.sender == account for t, _ in flagged)
            out.append(_signal(
                "risk_exposure", share * (0.5 if only_out else 1.0),
                f"{share:.0%} of this account's value was exchanged with {len(parties)} account{'s' if len(parties) > 1 else ''} already showing strong behavioural signals.",
                flagged[-1][0].ts, [t.id for t, _ in flagged], sorted(parties),
                facts=[["Flagged counterparties", str(len(parties))], ["Share of value", f"{share:.0%}"]],
                caveat="This account only sent funds, which is also how a victim would appear." if only_out else "Contact with a flagged account is not wrongdoing."))
    if bridge_pct >= 0.9 and betweenness > 0:
        out.append(_signal(
            "bridge", (bridge_pct - 0.9) / 0.1 * 0.7 + 0.3,
            f"Sits on more shortest money paths between other accounts than {bridge_pct:.0%} of the ledger.",
            last, facts=[["Betweenness", f"{betweenness:.4f}"]], caveat="Employers and busy businesses are natural bridges."))
    return out


def combine(signals: list[dict]) -> dict:
    raw = {c: round(sum(s["points"] for s in signals if s["category"] == c), 1) for c in CAPS}
    capped = {c: min(CAPS[c], raw[c]) for c in CAPS}
    score = round(sum(capped.values()), 1)
    return dict(score=score, band=band(score), signals=sorted(signals, key=lambda s: -s["points"]),
                breakdown=[dict(category=c, label=CATEGORY_LABEL[c], points=round(capped[c], 1), raw=raw[c], cap=CAPS[c]) for c in CAPS])


def score_transaction(t: Txn, sender: float, receiver: float, patterns: list[str], typical: float, money) -> dict:
    """Transaction risk: endpoint risk (50) + pattern participation (35) + size vs sender norm (15)."""
    parts = [dict(label="Sender account risk", points=round(sender * 0.25, 1), cap=25, detail=f"Sender scores {sender:.0f} of 100."),
             dict(label="Receiver account risk", points=round(receiver * 0.25, 1), cap=25, detail=f"Receiver scores {receiver:.0f} of 100.")]
    if patterns:
        parts.append(dict(label="Part of a detected pattern", points=float(min(35, 15 + 10 * (len(patterns) - 1))), cap=35,
                          detail="Supports: " + ", ".join(patterns) + "."))
    ratio = t.amount / typical if typical else 1
    if ratio >= 3 and t.amount >= 5000:
        parts.append(dict(label="Large for this sender", points=round(15 * clamp((ratio - 1) / 9), 1), cap=15,
                          detail=f"{ratio:.1f} times the sender's median transfer of {money(typical)}."))
    score = round(min(100, sum(p["points"] for p in parts)), 1)
    return dict(score=score, band=band(score), parts=parts)
