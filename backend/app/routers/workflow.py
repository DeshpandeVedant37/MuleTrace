"""Alerts, investigations and reports."""
from __future__ import annotations

from collections import Counter
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import serializers as ser
from ..config import REPORT_DIR, iso, now_ist
from ..database import get_db
from ..intelligence import investigation_engine as engine
from ..intelligence.pipeline import Analysis
from ..reporting.pdf_report import build_report
from ..security import current_user
from .deps import analysis

router = APIRouter(prefix="/api", tags=["workflow"], dependencies=[Depends(current_user)])


def _alert(db: Session, alert_id: str) -> m.Alert:
    row = db.get(m.Alert, alert_id)
    if row is None:
        raise HTTPException(404, f"Alert {alert_id} was not found.")
    return row


@router.get("/alerts")
def alerts(status: str | None = None, band: str | None = None, category: str | None = None, q: str = Query("", max_length=80),
           sort: Literal["risk_score", "detected_at"] = "risk_score", a: Analysis = Depends(analysis), db: Session = Depends(get_db)):
    rows = [ser.alert(a, x) for x in db.scalars(select(m.Alert))]
    counts = Counter(r["status"] for r in rows)
    n = q.strip().lower()
    rows = [r for r in rows if (not status or r["status"] == status) and (not band or r["band"] == band) and (not category or r["category"] == category)
            and (not n or n in r["id"].lower() or n in r["account"]["id"].lower() or n in r["account"]["name"].lower() or n in r["detection_type"].lower())]
    rows.sort(key=lambda r: r[sort], reverse=True)
    return dict(items=rows, total=len(rows), counts=counts)


@router.get("/alerts/{alert_id}")
def alert(alert_id: str, a: Analysis = Depends(analysis), db: Session = Depends(get_db)):
    return ser.alert(a, _alert(db, alert_id), detail=True)


class AlertAction(BaseModel):
    action: Literal["review", "escalate", "dismiss", "reopen", "convert"]
    reason: str = Field("", max_length=2000)


@router.post("/alerts/{alert_id}/action")
def alert_action(alert_id: str, body: AlertAction, a: Analysis = Depends(analysis), db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    row = _alert(db, alert_id)
    if body.action == "dismiss" and len(body.reason.strip()) < 5:
        raise HTTPException(422, "Give a reason for dismissing this alert.")
    if row.status == "Converted" and body.action != "convert":
        raise HTTPException(409, f"This alert is already part of {row.investigation_id}.")
    if body.action == "convert":
        if row.investigation_id:
            raise HTTPException(409, f"This alert is already part of {row.investigation_id}.")
        network = a.networks_by_id.get(a.network_of.get(row.account_id, ""))
        members = network["members"] if network else []
        band = ser.band(row.risk_score)
        inv = engine.create(
            db, a, user.name, title=f"{row.detection_type}: {a.accounts[row.account_id].holder_name}",
            description=f"Opened from alert {row.id}. {row.summary}", priority=band if band in engine.PRIORITIES else "Medium",
            accounts=[row.account_id, *members], transactions=[t for t in row.transaction_ids if t in a.txn_by_id])
        row.investigation_id = inv.id
    row.status = {"review": "Reviewed", "escalate": "Escalated", "dismiss": "Dismissed", "reopen": "New", "convert": "Converted"}[body.action]
    row.status_reason, row.status_at, row.seen = body.reason.strip(), now_ist(), True
    db.commit()
    return ser.alert(a, row, detail=True)


# ------------------------------------------------------------ investigations
Status = Literal["New", "Under Review", "Escalated", "Resolved", "Closed"]
Priority = Literal["Low", "Medium", "High", "Critical"]


class NewInvestigation(BaseModel):
    title: str = Field(min_length=3, max_length=160)
    description: str = Field("", max_length=5000)
    priority: Priority = "Medium"
    accounts: list[str] = Field(default_factory=list, max_length=200)
    transactions: list[str] = Field(default_factory=list, max_length=1000)

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        if len(v.strip()) < 3:
            raise ValueError("Enter a title of at least 3 characters")
        return v.strip()


class EditInvestigation(BaseModel):
    title: str | None = Field(None, min_length=3, max_length=160)
    description: str | None = Field(None, max_length=5000)
    status: Status | None = None
    priority: Priority | None = None


class Attachments(BaseModel):
    accounts: list[str] = Field(default_factory=list, max_length=200)
    transactions: list[str] = Field(default_factory=list, max_length=1000)


class NoteBody(BaseModel):
    body: str = Field(min_length=1, max_length=5000)


def _inv(db: Session, inv_id: str) -> m.Investigation:
    row = db.get(m.Investigation, inv_id)
    if row is None:
        raise HTTPException(404, f"Investigation {inv_id} was not found.")
    return row


@router.get("/investigations")
def investigations(a: Analysis = Depends(analysis), db: Session = Depends(get_db)):
    return [engine.summary(a, x) for x in db.scalars(select(m.Investigation).order_by(m.Investigation.updated_at.desc(), m.Investigation.id.desc()))]


@router.post("/investigations", status_code=201)
def create(body: NewInvestigation, a: Analysis = Depends(analysis), db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    try:
        inv = engine.create(db, a, user.name, **body.model_dump())
    except ValueError as exc:
        db.rollback()
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return engine.detail(db, a, inv)


@router.get("/investigations/{inv_id}")
def investigation(inv_id: str, a: Analysis = Depends(analysis), db: Session = Depends(get_db)):
    return engine.detail(db, a, _inv(db, inv_id))


@router.patch("/investigations/{inv_id}")
def edit(inv_id: str, body: EditInvestigation, a: Analysis = Depends(analysis), db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    inv = _inv(db, inv_id)
    for key, value in body.model_dump(exclude_none=True).items():
        value = value.strip()
        old = getattr(inv, key)
        if key == "title" and len(value) < 3:
            raise HTTPException(422, "Enter a title of at least 3 characters.")
        if old == value:
            continue
        setattr(inv, key, value)
        text = f"{key.capitalize()} changed from {old} to {value}" if key in ("status", "priority") else f"{key.capitalize()} updated"
        engine.record(db, inv, key, text, user.name)
    db.commit()
    return engine.detail(db, a, inv)


@router.post("/investigations/{inv_id}/attachments")
def attach(inv_id: str, body: Attachments, a: Analysis = Depends(analysis), db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    inv = _inv(db, inv_id)
    try:
        added = engine.attach(db, a, inv, body.accounts, body.transactions, user.name)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return dict(added=added, investigation=engine.detail(db, a, inv))


@router.delete("/investigations/{inv_id}/{kind}/{ref}")
def detach(inv_id: str, kind: Literal["accounts", "transactions"], ref: str, a: Analysis = Depends(analysis), db: Session = Depends(get_db),
           user: m.User = Depends(current_user)):
    inv = _inv(db, inv_id)
    items, key = (inv.accounts, "account_id") if kind == "accounts" else (inv.transactions, "transaction_id")
    row = next((x for x in items if getattr(x, key) == ref), None)
    if row is None:
        raise HTTPException(404, "That item is not attached to this investigation.")
    items.remove(row)
    engine.record(db, inv, kind, f"Removed {kind[:-1]} {ref}", user.name)
    db.commit()
    return engine.detail(db, a, inv)


@router.post("/investigations/{inv_id}/notes", status_code=201)
def add_note(inv_id: str, body: NoteBody, a: Analysis = Depends(analysis), db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    inv = _inv(db, inv_id)
    if not body.body.strip():
        raise HTTPException(422, "Write something before saving the note.")
    inv.notes.append(m.Note(author=user.name, body=body.body.strip()))
    engine.record(db, inv, "note", "Note added", user.name)
    db.commit()
    return engine.detail(db, a, inv)


@router.put("/investigations/{inv_id}/notes/{note_id}")
def edit_note(inv_id: str, note_id: int, body: NoteBody, a: Analysis = Depends(analysis), db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    inv = _inv(db, inv_id)
    note = next((n for n in inv.notes if n.id == note_id), None)
    if note is None:
        raise HTTPException(404, "That note was not found.")
    if not body.body.strip():
        raise HTTPException(422, "A note cannot be empty.")
    note.body, note.updated_at = body.body.strip(), now_ist()
    engine.record(db, inv, "note", "Note edited", user.name)
    db.commit()
    return engine.detail(db, a, inv)


# ------------------------------------------------------------------- reports
def _report(r: m.Report) -> dict:
    return dict(id=r.id, investigation_id=r.investigation_id, title=r.title, sha256=r.sha256, size_bytes=r.size_bytes, pages=r.pages,
                created_by=r.created_by, created_at=iso(r.created_at))


@router.get("/reports")
def reports(investigation_id: str | None = None, db: Session = Depends(get_db)):
    query = select(m.Report).order_by(m.Report.created_at.desc(), m.Report.id.desc())
    return [_report(r) for r in db.scalars(query.where(m.Report.investigation_id == investigation_id) if investigation_id else query)]


@router.post("/investigations/{inv_id}/report", status_code=201)
def generate(inv_id: str, a: Analysis = Depends(analysis), db: Session = Depends(get_db), user: m.User = Depends(current_user)):
    inv = _inv(db, inv_id)
    if not inv.accounts:
        raise HTTPException(422, "Attach at least one account before generating a report.")
    report_id = engine.next_id(db, m.Report, "RPT")
    data = engine.detail(db, a, inv)
    reviews = {(r.account_id, r.signal_id): r for r in db.scalars(select(m.FindingReview))}
    filename = f"{report_id}_{inv.id}.pdf"
    meta = build_report(REPORT_DIR / filename, report_id, data, a, reviews, user.name)
    row = m.Report(id=report_id, investigation_id=inv.id, title=inv.title, filename=filename, created_by=user.name, **meta)
    db.add(row)
    engine.record(db, inv, "report", f"Report {report_id} generated", user.name)
    db.commit()
    return _report(row)


@router.get("/reports/{report_id}/download")
def download(report_id: str, db: Session = Depends(get_db)):
    row = db.get(m.Report, report_id)
    if row is None or not (REPORT_DIR / row.filename).exists():
        raise HTTPException(404, "That report file is no longer available. Generate it again.")
    return FileResponse(REPORT_DIR / row.filename, media_type="application/pdf", filename=row.filename)
