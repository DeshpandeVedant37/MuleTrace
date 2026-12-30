"""Settings, dataset management, engine validation and demo reset."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import serializers as ser
from ..config import IST, now_ist
from ..database import get_db
from ..dataset_adapters import LEDGER_ADAPTERS, DatasetError, EllipticAdapter
from ..intelligence import pipeline
from ..intelligence.risk_engine import CAPS, CATEGORY_LABEL, SIGNALS
from ..intelligence.settings import BANDS, DetectionConfig
from ..security import current_user
from ..seed import load_dataset, reset_demo
from .deps import analysis, known_account

router = APIRouter(prefix="/api", tags=["system"], dependencies=[Depends(current_user)])
MAX_UPLOAD = 700 * 1024 * 1024


@router.get("/settings")
def settings(a: pipeline.Analysis = Depends(analysis)):
    schema = DetectionConfig.model_json_schema()["properties"]
    return dict(
        detection=[dict(key=k, value=getattr(a.config, k), default=p["default"], min=p["minimum"], max=p["maximum"], title=p["title"], description=p["description"]) for k, p in schema.items()],
        signals=[dict(id=k, category=c, category_label=CATEGORY_LABEL[c], title=t, weight=w) for k, (c, t, w) in SIGNALS.items()],
        caps=CAPS, bands=[dict(name=n, floor=f) for f, n in BANDS], dataset=a.dataset,
        counts=dict(accounts=len(a.accounts), transactions=len(a.txns), identifiers=len(a.identifiers)), analysis_ms=a.duration_ms)


@router.put("/settings/detection")
def update_detection(body: DetectionConfig, db: Session = Depends(get_db)):
    pipeline.put_setting(db, "detection", body.model_dump())
    return settings(pipeline.refresh(db))


@router.get("/validation")
def validation(a: pipeline.Analysis = Depends(analysis), db: Session = Depends(get_db)):
    """Compare engine output with labels known from generation. Detection never sees them."""
    truth = [g for g in db.scalars(select(m.GroundTruth)) if a.accounts[g.account_id].kind == "bank_account"]
    if not truth:
        return dict(available=False)
    threshold = a.config.alert_threshold
    flagged = lambda g: a.score(g.account_id) >= threshold or g.account_id in a.network_of
    table = Counter((g.label, flagged(g)) for g in truth)
    tp, fn, fp = table["suspicious", True], table["suspicious", False], table["legitimate", True] + table["ambiguous", True]
    scenarios: dict[str, list] = defaultdict(list)
    for g in truth:
        if g.label != "legitimate":
            scenarios[g.scenario].append(g)
    return dict(
        available=True, threshold=threshold, precision=round(tp / (tp + fp), 3) if tp + fp else None, recall=round(tp / (tp + fn), 3) if tp + fn else None,
        table=[dict(label=l, flagged=table[l, True], not_flagged=table[l, False]) for l in ("suspicious", "ambiguous", "legitimate")],
        scenarios=[dict(name=k, label=v[0].label, accounts=len(v), flagged=sum(map(flagged, v)), mean_score=round(sum(a.score(g.account_id) for g in v) / len(v), 1)) for k, v in sorted(scenarios.items())],
        note="Labels come from the dataset, not from real cases. The rules and the synthetic scenarios were designed together, so these figures show the engine works as intended. They do not estimate real-world accuracy.")


@router.post("/demo/reset")
def reset(db: Session = Depends(get_db)):
    a = reset_demo(db)
    return dict(accounts=len(a.accounts), transactions=len(a.txns), networks=len(a.networks))


class NewTransaction(BaseModel):
    sender_id: str = Field(max_length=40)
    receiver_id: str = Field(max_length=40)
    amount: float = Field(gt=0, le=1e9, allow_inf_nan=False)
    timestamp: datetime | None = None
    type: Literal["UPI", "IMPS", "NEFT", "RTGS", "CARD"] = "IMPS"
    narration: str = Field("", max_length=160)


@router.post("/transactions", status_code=201, tags=["intelligence"])
def ingest(body: NewTransaction, a: pipeline.Analysis = Depends(analysis), db: Session = Depends(get_db)):
    """Add one transfer to the ledger and recalculate everything."""
    known_account(a, body.sender_id), known_account(a, body.receiver_id)
    if body.sender_id == body.receiver_id:
        raise HTTPException(422, "Sender and receiver must be different accounts.")
    stamp = body.timestamp or now_ist()
    if stamp.tzinfo:
        stamp = stamp.astimezone(IST).replace(tzinfo=None)
    if stamp > now_ist():
        raise HTTPException(422, "A settled transfer cannot be dated in the future.")
    before = a.score(body.sender_id), a.score(body.receiver_id)
    serial = sum(x.startswith("TXN-M") for x in a.txn_by_id) + 1
    row = m.Transaction(id=f"TXN-M{serial:05d}", sender_id=body.sender_id, receiver_id=body.receiver_id, amount=round(body.amount, 2), timestamp=stamp,
                        txn_type=body.type, narration=body.narration or "Added in Settings", is_synthetic=bool(a.dataset.get("synthetic")))
    db.add(row)
    db.commit()
    fresh = pipeline.refresh(db)
    return dict(transaction=ser.txn(fresh, fresh.txn_by_id[row.id]),
                sender=dict(before=before[0], after=fresh.score(body.sender_id)), receiver=dict(before=before[1], after=fresh.score(body.receiver_id)))


@router.post("/datasets/import")
def import_dataset(source: Literal["csv", "paysim", "ieee_cis", "elliptic"] = Form(), max_rows: int = Form(1500, ge=50, le=5000),
                   file: UploadFile = File(), secondary: UploadFile | None = File(None), db: Session = Depends(get_db)):
    if (file.size or 0) > MAX_UPLOAD:
        raise HTTPException(413, "That file is larger than 700 MB.")
    try:
        if source == "elliptic":
            return dict(mode="structural", result=EllipticAdapter().analyse(file.file, secondary.file if secondary else None))
        data = LEDGER_ADAPTERS[source].load(file.file, max_rows, now_ist(), secondary.file if secondary else None)
    except DatasetError as exc:
        raise HTTPException(422, str(exc)) from exc
    a = load_dataset(db, data, synthetic=False)
    return dict(mode="ledger", name=data.name, accounts=len(a.accounts), transactions=len(a.txns), networks=len(a.networks), notes=data.notes)
