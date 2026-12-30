"""Shapes shared by several routers."""
from __future__ import annotations

from .config import iso
from .intelligence.pipeline import Analysis
from .intelligence.risk_engine import band
from .intelligence.transaction_engine import Txn


def party(a: Analysis, account_id: str) -> dict:
    x = a.accounts[account_id]
    score = a.score(account_id)
    return dict(id=x.id, name=x.holder_name, kind=x.kind, type=x.account_type, score=score, band=band(score), network=a.network_of.get(x.id))


def txn(a: Analysis, t: Txn) -> dict:
    risk = a.txn_risk[t.id]
    return dict(id=t.id, sender=party(a, t.sender), receiver=party(a, t.receiver), amount=t.amount, timestamp=iso(t.ts),
                type=t.type, status=t.status, narration=t.narration, score=risk["score"], band=risk["band"])


def account_row(a: Analysis, account_id: str) -> dict:
    x, act = a.accounts[account_id], a.acts[account_id]
    items, f = act.all, act.features
    top = a.risk[account_id]["signals"][:1]
    return dict(**party(a, account_id), bank=x.bank, city=x.city, opened_at=iso(x.opened_at), synthetic=x.is_synthetic,
                in_count=f["in_count"], out_count=f["out_count"], in_amount=f["in_amount"], out_amount=f["out_amount"],
                connected=len(set(a.graph.pred[account_id]) | set(a.graph.succ[account_id])),
                first_seen=iso(items[0].ts) if items else None, last_seen=iso(items[-1].ts) if items else None,
                lead_signal=top[0]["title"] if top else None, signal_count=len(a.risk[account_id]["signals"]))


def signal(s: dict) -> dict:
    return {**s, "at": iso(s["at"])}


def network(a: Analysis, n: dict, with_members: bool = False) -> dict:
    out = {k: n[k] for k in ("id", "label", "size", "internal_value", "inbound_value", "sources", "transfers", "density", "peak_score", "mean_score")}
    out |= dict(first=iso(n["first"]), last=iso(n["last"]), band=band(n["mean_score"]))
    if with_members:
        out["members"] = [dict(**party(a, x), role=n["roles"][x]) for x in n["members"]]
    return out


def alert(a: Analysis, x, detail: bool = False) -> dict:
    out = dict(id=x.id, account=party(a, x.account_id), detection_type=x.detection_type, category=x.category, risk_score=x.risk_score,
               band=band(x.risk_score), summary=x.summary, detected_at=iso(x.detected_at), status=x.status, status_reason=x.status_reason,
               status_at=iso(x.status_at), investigation_id=x.investigation_id, seen=x.seen,
               connected_count=len(x.connected_accounts), transaction_count=len(x.transaction_ids))
    if detail:
        out["evidence"] = x.evidence
        out["connected_accounts"] = [party(a, c) for c in x.connected_accounts if c in a.accounts]
        out["transactions"] = [txn(a, a.txn_by_id[t]) for t in x.transaction_ids if t in a.txn_by_id]
    return out
