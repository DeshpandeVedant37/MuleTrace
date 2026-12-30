"""Read endpoints: overview, accounts, transactions, search, notifications."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .. import models as m
from .. import serializers as ser
from ..config import iso
from ..database import get_db
from ..intelligence import graph_engine
from ..intelligence.investigation_engine import OPEN, STATUSES
from ..intelligence.pipeline import Analysis
from ..security import current_user
from .deps import analysis, known_account

router = APIRouter(prefix="/api", tags=["intelligence"], dependencies=[Depends(current_user)])
BANDS = Literal["Low", "Elevated", "High", "Critical"]


def _thumb(a: Analysis, n: dict) -> dict:
    pos = graph_engine.layout(a.assoc, n["members"])
    sub = a.graph.subgraph(n["members"])
    return dict(nodes=[dict(id=x, x=p[0], y=p[1], score=a.score(x), kind=a.accounts[x].kind) for x, p in pos.items()],
                edges=[[s, t] for s, t in sub.edges])


@router.get("/overview")
def overview(a: Analysis = Depends(analysis), db: Session = Depends(get_db)):
    settled = [t for t in a.txns if t.status == "Settled"]
    risky = [t for t in settled if a.txn_risk[t.id]["score"] >= 50]
    risky_ids = {t.id for t in risky}
    daily: dict[date, list[float]] = defaultdict(lambda: [0.0, 0.0, 0, 0])
    if settled:
        day, last = settled[0].ts.date(), a.data_as_of.date()
        while day <= last:
            daily[day]
            day += timedelta(days=1)
    for t in settled:
        row, flag = daily[t.ts.date()], t.id in risky_ids
        row[1 if flag else 0] += t.amount
        row[2] += 1
        row[3] += flag
    banks = [x for x in a.accounts if a.accounts[x].kind == "bank_account"]
    bands = Counter(a.risk[x]["band"] for x in banks)
    invs = Counter(db.scalars(select(m.Investigation.status)))
    alerts = list(db.scalars(select(m.Alert).order_by(m.Alert.risk_score.desc())))
    pending = [x for x in alerts if x.status in ("New", "Escalated")]
    members = {x for n in a.networks for x in n["members"]}
    return dict(
        as_of=iso(a.data_as_of), dataset=a.dataset, analysis_ms=a.duration_ms,
        metrics=dict(monitored=len(banks), parties=len(a.accounts), transactions=len(settled), suspicious=bands["High"] + bands["Critical"],
                     elevated=bands["Elevated"], active_investigations=sum(invs[s] for s in OPEN), suspicious_volume=round(sum(t.amount for t in risky), 2),
                     suspicious_transactions=len(risky), total_volume=round(sum(t.amount for t in settled), 2), networks=len(a.networks),
                     network_accounts=len(members), network_inflow=round(sum(n["inbound_value"] for n in a.networks), 2),
                     network_sources=len({s for x in members for s in a.graph.pred[x] if s not in members}), pending_alerts=len(pending)),
        activity=[dict(date=d.isoformat(), other=round(v[0], 2), flagged=round(v[1], 2), count=v[2], flagged_count=v[3]) for d, v in sorted(daily.items())],
        distribution=[dict(id=x, name=a.accounts[x].holder_name, score=a.score(x), band=a.risk[x]["band"]) for x in banks],
        bands={b: bands[b] for b in ("Low", "Elevated", "High", "Critical")},
        networks=[dict(**ser.network(a, n), thumb=_thumb(a, n)) for n in a.networks],
        investigations={s: invs[s] for s in STATUSES},
        alerts=[ser.alert(a, x) for x in pending[:6]],
        recent=[ser.txn(a, t) for t in sorted(risky, key=lambda t: t.ts, reverse=True)[:7]])


# ------------------------------------------------------------------ accounts
@router.get("/accounts")
def accounts(a: Analysis = Depends(analysis), q: str = Query("", max_length=80), band: BANDS | None = None,
             kind: Literal["bank_account", "merchant", "beneficiary"] | None = None, signal: str | None = Query(None, max_length=40),
             sort: Literal["score", "name", "in_amount", "out_amount", "connected", "last_seen"] = "score",
             order: Literal["asc", "desc"] = "desc", page: int = Query(1, ge=1), size: int = Query(25, ge=1, le=100)):
    needle = q.strip().lower()
    rows = [ser.account_row(a, x) for x, acc in a.accounts.items()
            if (not needle or needle in x.lower() or needle in acc.holder_name.lower() or any(needle in a.identifiers[i].label.lower() for i in a.ids_of.get(x, [])))
            and (not band or a.risk[x]["band"] == band) and (not kind or acc.kind == kind)
            and (not signal or any(s["id"] == signal for s in a.risk[x]["signals"]))]
    rows.sort(key=lambda r: (r[sort] is not None, r[sort] if r[sort] is not None else 0), reverse=order == "desc")
    return dict(total=len(rows), page=page, size=size, items=rows[(page - 1) * size: page * size])


@router.get("/accounts/{account_id}")
def account(account_id: str, a: Analysis = Depends(analysis), db: Session = Depends(get_db)):
    known_account(a, account_id)
    act, risk = a.acts[account_id], a.risk[account_id]
    reviews = {r.signal_id: dict(verdict=r.verdict, rationale=r.rationale, author=r.author, at=iso(r.created_at))
               for r in db.scalars(select(m.FindingReview).where(m.FindingReview.account_id == account_id))}
    ties: dict[str, dict] = {}
    for t in act.all:
        incoming = t.receiver == account_id
        other = t.sender if incoming else t.receiver
        tie = ties.setdefault(other, dict(in_amount=0.0, out_amount=0.0, count=0))
        tie["in_amount" if incoming else "out_amount"] += t.amount
        tie["count"] += 1
    days: dict[date, list[float]] = defaultdict(lambda: [0.0, 0.0])
    for t in act.all:
        days[t.ts.date()][0 if t.receiver == account_id else 1] += t.amount
    alert = db.scalar(select(m.Alert).where(m.Alert.account_id == account_id))
    cases = db.execute(select(m.Investigation.id, m.Investigation.title, m.Investigation.status).join(m.InvestigationAccount)
                       .where(m.InvestigationAccount.account_id == account_id)).all()
    signals = [dict(**ser.signal(s), review=reviews.get(s["id"]), account_refs=[ser.party(a, x) for x in s["accounts"][:12]]) for s in risk["signals"]]
    network = a.network_of.get(account_id)
    return dict(
        **ser.account_row(a, account_id), breakdown=risk["breakdown"], signals=signals,
        centrality={k: round(v, 5) for k, v in a.centrality[account_id].items()}, community=a.community.get(account_id),
        anomaly=a.anomaly.get(account_id), features=act.features,
        identifiers=[dict(id=i, kind=a.identifiers[i].kind, label=a.identifiers[i].label,
                          shared_with=[ser.party(a, x) for x in a.shared.get(i, []) if x != account_id]) for i in a.ids_of.get(account_id, [])],
        counterparties=sorted((dict(**ser.party(a, k), **v) for k, v in ties.items()), key=lambda r: -(r["in_amount"] + r["out_amount"]))[:30],
        daily=[dict(date=d.isoformat(), inflow=round(v[0], 2), outflow=round(v[1], 2)) for d, v in sorted(days.items())],
        network_info=ser.network(a, a.networks_by_id[network]) if network else None, alert=ser.alert(a, alert) if alert else None,
        investigations=[dict(id=c.id, title=c.title, status=c.status) for c in cases])


class Review(BaseModel):
    verdict: Literal["disputed", "supported", "none"]
    rationale: str = Field("", max_length=2000)


@router.put("/accounts/{account_id}/signals/{signal_id}/review")
def review_signal(account_id: str, signal_id: str, body: Review, a: Analysis = Depends(analysis), db: Session = Depends(get_db),
                  user: m.User = Depends(current_user)):
    known_account(a, account_id)
    if signal_id not in {s["id"] for s in a.risk[account_id]["signals"]}:
        raise HTTPException(404, "That signal is not present on this account.")
    if body.verdict == "disputed" and not body.rationale.strip():
        raise HTTPException(422, "Give a reason when disputing a finding.")
    existing = db.get(m.FindingReview, (account_id, signal_id))
    if existing:
        db.delete(existing)
        db.flush()
    if body.verdict != "none":
        db.add(m.FindingReview(account_id=account_id, signal_id=signal_id, verdict=body.verdict, rationale=body.rationale.strip(), author=user.name))
    db.commit()
    return dict(ok=True)


# -------------------------------------------------------------- transactions
@router.get("/transactions")
def transactions(a: Analysis = Depends(analysis), q: str = Query("", max_length=80), account: str | None = None, type: str | None = None,
                 status: str | None = None, band: BANDS | None = None, min_amount: float | None = Query(None, ge=0), max_amount: float | None = Query(None, ge=0),
                 date_from: date | None = None, date_to: date | None = None,
                 sort: Literal["timestamp", "amount", "score", "id", "sender", "receiver", "type", "status"] = "timestamp",
                 order: Literal["asc", "desc"] = "desc", page: int = Query(1, ge=1), size: int = Query(25, ge=1, le=200)):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "The start date is after the end date.")
    if min_amount is not None and max_amount is not None and min_amount > max_amount:
        raise HTTPException(422, "The minimum amount is larger than the maximum.")
    needle = q.strip().lower()
    name = lambda x: a.accounts[x].holder_name.lower()
    lo = datetime.combine(date_from, time.min) if date_from else None
    hi = datetime.combine(date_to, time.max) if date_to else None
    rows = [t for t in a.txns if
            (not needle or needle in t.id.lower() or needle in t.sender.lower() or needle in t.receiver.lower() or needle in name(t.sender)
             or needle in name(t.receiver) or needle in t.narration.lower())
            and (not account or account in (t.sender, t.receiver)) and (not type or t.type == type) and (not status or t.status == status)
            and (not band or a.txn_risk[t.id]["band"] == band) and (min_amount is None or t.amount >= min_amount)
            and (max_amount is None or t.amount <= max_amount) and (not lo or t.ts >= lo) and (not hi or t.ts <= hi)]
    keys = dict(timestamp=lambda t: t.ts, amount=lambda t: t.amount, score=lambda t: a.txn_risk[t.id]["score"], id=lambda t: t.id,
                sender=lambda t: name(t.sender), receiver=lambda t: name(t.receiver), type=lambda t: t.type, status=lambda t: t.status)
    rows.sort(key=keys[sort], reverse=order == "desc")
    return dict(total=len(rows), value=round(sum(t.amount for t in rows if t.status == "Settled"), 2), page=page, size=size,
                items=[ser.txn(a, t) for t in rows[(page - 1) * size: page * size]],
                types=sorted({t.type for t in a.txns}), statuses=sorted({t.status for t in a.txns}))


@router.get("/transactions/{txn_id}")
def transaction(txn_id: str, a: Analysis = Depends(analysis)):
    t = a.txn_by_id.get(txn_id)
    if t is None:
        raise HTTPException(404, f"Transaction {txn_id} is not in the ledger.")
    near = timedelta(hours=72)
    before = [x for x in a.acts[t.sender].inflow if t.ts - near <= x.ts <= t.ts and x.id != t.id][-6:]
    after = [x for x in a.acts[t.receiver].outflow if t.ts <= x.ts <= t.ts + near and x.id != t.id][:6]
    same = [x for x in a.txns if x.id != t.id and {x.sender, x.receiver} == {t.sender, t.receiver}][-8:]
    indicators = [dict(account=ser.party(a, acc), id=s["id"], title=s["title"], detail=s["detail"], category_label=s["category_label"], caveat=s["caveat"])
                  for acc in (t.sender, t.receiver) for s in a.risk[acc]["signals"] if t.id in s["transactions"]]
    return dict(**ser.txn(a, t), risk_parts=a.txn_risk[t.id]["parts"], synthetic=a.accounts[t.sender].is_synthetic,
                sender_detail=ser.account_row(a, t.sender), receiver_detail=ser.account_row(a, t.receiver),
                previous=[ser.txn(a, x) for x in before], subsequent=[ser.txn(a, x) for x in after], related=[ser.txn(a, x) for x in same],
                indicators=indicators)


# ------------------------------------------------------- search/notifications
@router.get("/search")
def search(q: str = Query(min_length=1, max_length=80), a: Analysis = Depends(analysis), db: Session = Depends(get_db)):
    n = q.strip().lower()
    found = sorted((x for x, acc in a.accounts.items() if n in x.lower() or n in acc.holder_name.lower()), key=lambda x: -a.score(x))[:7]
    idents = [i for i in a.identifiers.values() if n in i.label.lower() or n in i.id.lower()]
    idents.sort(key=lambda i: -len(a.shared.get(i.id, [])))
    return dict(
        accounts=[ser.party(a, x) for x in found], transactions=[ser.txn(a, t) for t in a.txns if n in t.id.lower()][:5],
        identifiers=[dict(id=i.id, kind=i.kind, label=i.label, accounts=[x for x, ids in a.ids_of.items() if i.id in ids]) for i in idents[:4]],
        networks=[ser.network(a, x) for x in a.networks if n in x["id"].lower() or n in x["label"].lower()],
        investigations=[dict(id=i.id, title=i.title, status=i.status) for i in db.scalars(select(m.Investigation)) if n in i.id.lower() or n in i.title.lower()][:5],
        alerts=[ser.alert(a, x) for x in db.scalars(select(m.Alert)) if n in x.id.lower()][:4])


@router.get("/notifications")
def notifications(a: Analysis = Depends(analysis), db: Session = Depends(get_db)):
    rows = list(db.scalars(select(m.Alert).where(m.Alert.status == "New").order_by(m.Alert.detected_at.desc())))
    return dict(unread=sum(not x.seen for x in rows), items=[ser.alert(a, x) for x in rows[:12]])


@router.post("/notifications/read", status_code=204)
def notifications_read(db: Session = Depends(get_db)):
    db.execute(update(m.Alert).values(seen=True))
    db.commit()
