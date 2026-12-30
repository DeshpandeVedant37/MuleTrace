"""Turns scored accounts into persistent, reviewable alerts."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import now_ist
from ..models import Alert


def build(analysis) -> list[dict]:
    """One alert per account: the strongest signal is the trigger, the rest is evidence."""
    out = []
    for account, risk in analysis.risk.items():
        if risk["score"] < analysis.config.alert_threshold or not risk["signals"]:
            continue
        signals = risk["signals"]
        lead = signals[0]
        connected = list(dict.fromkeys(a for s in signals for a in s["accounts"]))
        network = analysis.network_of.get(account)
        if network:
            connected = list(dict.fromkeys(connected + [m for m in analysis.networks_by_id[network]["members"] if m != account]))
        out.append(dict(
            account_id=account, detection_type=lead["title"], category=lead["category"], risk_score=risk["score"],
            summary=lead["detail"],
            evidence=[{k: s[k] for k in ("id", "title", "category", "category_label", "points", "weight", "detail", "facts", "caveat")} for s in signals],
            connected_accounts=connected[:40],
            transaction_ids=list(dict.fromkeys(t for s in signals for t in s["transactions"]))[:300],
            detected_at=max((s["at"] for s in signals if s["at"]), default=now_ist())))
    return sorted(out, key=lambda a: a["detected_at"])


def sync(db: Session, analysis) -> None:
    """Refresh analytical content without disturbing any analyst decision."""
    existing = {a.account_id: a for a in db.scalars(select(Alert))}
    serial = max((int(a.id.split("-")[-1]) for a in existing.values()), default=1000)
    current = build(analysis)
    for item in current:
        alert = existing.pop(item["account_id"], None)
        if alert is None:
            serial += 1
            db.add(Alert(id=f"ALR-{serial}", **item))
        else:
            for key, value in item.items():
                setattr(alert, key, value)
    for stale in existing.values():  # no longer supported by the data and never actioned
        if stale.status == "New":
            db.delete(stale)
    db.commit()
