"""Investigation workflow: persistence, history and the evidence timeline."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import serializers as ser
from ..config import iso, now_ist

STATUSES = ["New", "Under Review", "Escalated", "Resolved", "Closed"]
OPEN = {"New", "Under Review", "Escalated"}
PRIORITIES = ["Low", "Medium", "High", "Critical"]


def next_id(db: Session, model, prefix: str) -> str:
    serials = [int(x.split("-")[-1]) for x in db.scalars(select(model.id))]
    return f"{prefix}-{now_ist():%Y}-{max(serials, default=0) + 1:04d}"


def record(db: Session, inv: m.Investigation, kind: str, detail: str, author: str) -> None:
    inv.updated_at = now_ist()
    inv.events.append(m.InvestigationEvent(kind=kind, detail=detail, author=author))


def create(db: Session, a, author: str, title: str, description: str = "", priority: str = "Medium",
           accounts: list[str] = (), transactions: list[str] = ()) -> m.Investigation:
    inv = m.Investigation(id=next_id(db, m.Investigation, "INV"), title=title, description=description, priority=priority, created_by=author)
    db.add(inv)
    record(db, inv, "created", "Investigation opened", author)
    attach(db, a, inv, accounts, transactions, author)
    return inv


def attach(db: Session, a, inv: m.Investigation, accounts, transactions, author: str) -> int:
    have_a, have_t = {x.account_id for x in inv.accounts}, {x.transaction_id for x in inv.transactions}
    new_a = [x for x in dict.fromkeys(accounts) if x not in have_a]
    new_t = [x for x in dict.fromkeys(transactions) if x not in have_t]
    unknown = [x for x in new_a if x not in a.accounts] + [x for x in new_t if x not in a.txn_by_id]
    if unknown:
        raise ValueError(f"Not found in the ledger: {', '.join(unknown[:5])}")
    inv.accounts += [m.InvestigationAccount(account_id=x) for x in new_a]
    inv.transactions += [m.InvestigationTransaction(transaction_id=x) for x in new_t]
    if new_a:
        names = ", ".join(new_a[:3]) + (f" and {len(new_a) - 3} more" if len(new_a) > 3 else "")
        record(db, inv, "accounts", f"Attached {len(new_a)} account{'s' if len(new_a) > 1 else ''}: {names}", author)
    if new_t:
        record(db, inv, "transactions", f"Attached {len(new_t)} transaction{'s' if len(new_t) > 1 else ''}", author)
    return len(new_a) + len(new_t)


def summary(a, inv: m.Investigation) -> dict:
    scores = [a.score(x.account_id) for x in inv.accounts]
    return dict(id=inv.id, title=inv.title, description=inv.description, status=inv.status, priority=inv.priority,
                created_by=inv.created_by, created_at=iso(inv.created_at), updated_at=iso(inv.updated_at),
                account_count=len(inv.accounts), transaction_count=len(inv.transactions), note_count=len(inv.notes),
                value=round(sum(a.txn_by_id[t.transaction_id].amount for t in inv.transactions), 2), peak_score=max(scores, default=0))


def detail(db: Session, a, inv: m.Investigation) -> dict:
    accounts = [x.account_id for x in inv.accounts]
    alerts = list(db.scalars(select(m.Alert).where(m.Alert.account_id.in_(accounts)).order_by(m.Alert.detected_at)))
    txns = sorted((a.txn_by_id[x.transaction_id] for x in inv.transactions), key=lambda t: t.ts)
    timeline = [dict(kind="transaction", at=iso(t.ts), title=f"{a.money(t.amount)} from {a.accounts[t.sender].holder_name} to {a.accounts[t.receiver].holder_name}",
                     ref=t.id, detail=f"{t.type}, transaction risk {a.txn_risk[t.id]['score']:.0f}") for t in txns]
    timeline += [dict(kind="alert", at=iso(x.detected_at), title=f"{x.detection_type}: {a.accounts[x.account_id].holder_name}", ref=x.id, detail=x.summary) for x in alerts]
    timeline += [dict(kind="note", at=iso(n.created_at), title=f"Note by {n.author}", ref=str(n.id), detail=n.body) for n in inv.notes]
    timeline += [dict(kind="history", at=iso(e.created_at), title=e.detail, ref=str(e.id), detail=e.author) for e in inv.events]
    return dict(**summary(a, inv),
                accounts=sorted((ser.account_row(a, x) for x in accounts), key=lambda r: -r["score"]),
                transactions=[ser.txn(a, t) for t in txns], alerts=[ser.alert(a, x) for x in alerts],
                notes=[dict(id=n.id, author=n.author, body=n.body, created_at=iso(n.created_at), updated_at=iso(n.updated_at)) for n in inv.notes],
                history=[dict(id=e.id, kind=e.kind, detail=e.detail, author=e.author, at=iso(e.created_at)) for e in inv.events],
                timeline=sorted(timeline, key=lambda e: e["at"]))
