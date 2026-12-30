"""Database initialisation, dataset loading and demo reset."""
from __future__ import annotations

from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from . import models as m
from .config import DEMO_EMAIL, DEMO_NAME, DEMO_PASSWORD, REPORT_DIR, now_ist
from .database import Base, engine
from .dataset_adapters import CanonicalDataset, SyntheticAdapter
from .intelligence import pipeline
from .security import hash_password, verify_password

KEEP = {"users", "session_tokens"}


def load_dataset(db: Session, data: CanonicalDataset, synthetic: bool) -> pipeline.Analysis:
    """Replace the ledger and everything derived from it in one transaction."""
    detection = pipeline.get_setting(db, "detection", None)
    stale = [r.filename for r in db.scalars(select(m.Report))]
    for table in reversed(Base.metadata.sorted_tables):
        if table.name not in KEEP:
            db.execute(table.delete())
    for model, rows in ((m.Account, data.accounts), (m.Identifier, data.identifiers), (m.AccountIdentifier, data.links),
                        (m.Transaction, data.transactions), (m.GroundTruth, data.ground_truth)):
        if rows:
            db.execute(insert(model), rows)
    db.add(m.Setting(key="dataset", value=dict(name=data.name, currency=data.currency, notes=data.notes, synthetic=synthetic,
                                               loaded_at=now_ist().isoformat() + "+05:30")))
    if detection:
        db.add(m.Setting(key="detection", value=detection))
    db.commit()
    for name in stale:  # only files this application generated and recorded
        (REPORT_DIR / name).unlink(missing_ok=True)
    return pipeline.refresh(db)


def reset_demo(db: Session) -> pipeline.Analysis:
    db.query(m.Setting).filter(m.Setting.key == "detection").delete()
    return load_dataset(db, SyntheticAdapter().load(anchor=now_ist()), synthetic=True)


def initialise(db: Session) -> None:
    Base.metadata.create_all(engine)
    user = db.scalar(select(m.User).where(m.User.email == DEMO_EMAIL))
    if user and not verify_password(DEMO_PASSWORD, user.password_hash):
        # The configured password changed: apply it and end sessions opened with the old one.
        user.password_hash = hash_password(DEMO_PASSWORD)
        db.query(m.SessionToken).filter(m.SessionToken.user_id == user.id).delete()
        db.commit()
    if user is None:
        db.add(m.User(email=DEMO_EMAIL, name=DEMO_NAME, password_hash=hash_password(DEMO_PASSWORD)))
        db.commit()
    if not db.scalar(select(m.Account.id).limit(1)):
        reset_demo(db)
    else:
        pipeline.refresh(db)
