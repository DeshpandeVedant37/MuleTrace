from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .config import now_ist
from .database import Base


# --------------------------------------------------------------------- ledger
class Account(Base):
    """Any party able to send or receive money.

    kind: bank_account | merchant | beneficiary
    """

    __tablename__ = "accounts"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    holder_name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(20), default="bank_account", index=True)
    account_type: Mapped[str] = mapped_column(String(40), default="Savings")
    bank: Mapped[str] = mapped_column(String(80), default="")
    city: Mapped[str] = mapped_column(String(60), default="")
    opened_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=True)


class Identifier(Base):
    """A device or phone number observed against one or more accounts."""

    __tablename__ = "identifiers"
    id: Mapped[str] = mapped_column(String(60), primary_key=True)
    kind: Mapped[str] = mapped_column(String(20), index=True)  # device | phone
    label: Mapped[str] = mapped_column(String(80))
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=True)


class AccountIdentifier(Base):
    __tablename__ = "account_identifiers"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    identifier_id: Mapped[str] = mapped_column(ForeignKey("identifiers.id", ondelete="CASCADE"), primary_key=True)
    first_seen: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_seen: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class Transaction(Base):
    __tablename__ = "transactions"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    sender_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    receiver_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    amount: Mapped[float] = mapped_column(Float)
    timestamp: Mapped[datetime] = mapped_column(DateTime, index=True)
    txn_type: Mapped[str] = mapped_column(String(20), index=True)
    status: Mapped[str] = mapped_column(String(20), default="Settled")  # Settled | Pending | Reversed
    narration: Mapped[str] = mapped_column(String(160), default="")
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=True)
    __table_args__ = (Index("ix_txn_pair", "sender_id", "receiver_id"),)


class GroundTruth(Base):
    """Labels known only because the data was generated (or labelled at source).

    Detection never reads this table; it exists solely to validate the engine.
    """

    __tablename__ = "ground_truth"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    label: Mapped[str] = mapped_column(String(20))  # suspicious | ambiguous | legitimate
    scenario: Mapped[str] = mapped_column(String(80), default="")


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON)


# ---------------------------------------------------------------------- users
class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(120), unique=True)
    name: Mapped[str] = mapped_column(String(80))
    role: Mapped[str] = mapped_column(String(60), default="Financial Intelligence Analyst")
    password_hash: Mapped[str] = mapped_column(String(200))


class SessionToken(Base):
    __tablename__ = "session_tokens"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime)


# --------------------------------------------------------------------- alerts
class Alert(Base):
    __tablename__ = "alerts"
    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    detection_type: Mapped[str] = mapped_column(String(60))
    category: Mapped[str] = mapped_column(String(20))
    risk_score: Mapped[float] = mapped_column(Float)
    summary: Mapped[str] = mapped_column(Text)
    evidence: Mapped[Any] = mapped_column(JSON, default=list)
    connected_accounts: Mapped[Any] = mapped_column(JSON, default=list)
    transaction_ids: Mapped[Any] = mapped_column(JSON, default=list)
    detected_at: Mapped[datetime] = mapped_column(DateTime)
    status: Mapped[str] = mapped_column(String(20), default="New", index=True)
    status_reason: Mapped[str] = mapped_column(Text, default="")
    status_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    investigation_id: Mapped[str | None] = mapped_column(String(30), nullable=True)
    seen: Mapped[bool] = mapped_column(Boolean, default=False)
    __table_args__ = (UniqueConstraint("account_id", name="uq_alert_account"),)


class FindingReview(Base):
    """An analyst's challenge to, or support for, one signal on one account."""

    __tablename__ = "finding_reviews"
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    signal_id: Mapped[str] = mapped_column(String(40), primary_key=True)
    verdict: Mapped[str] = mapped_column(String(20))  # disputed | supported
    rationale: Mapped[str] = mapped_column(Text, default="")
    author: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


# ------------------------------------------------------------- investigations
class Investigation(Base):
    __tablename__ = "investigations"
    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    title: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="New", index=True)
    priority: Mapped[str] = mapped_column(String(20), default="Medium")
    created_by: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    accounts: Mapped[list["InvestigationAccount"]] = relationship(cascade="all, delete-orphan")
    transactions: Mapped[list["InvestigationTransaction"]] = relationship(cascade="all, delete-orphan")
    notes: Mapped[list["Note"]] = relationship(cascade="all, delete-orphan", order_by="Note.created_at")
    events: Mapped[list["InvestigationEvent"]] = relationship(
        cascade="all, delete-orphan", order_by="InvestigationEvent.id"
    )


class InvestigationAccount(Base):
    __tablename__ = "investigation_accounts"
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    added_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class InvestigationTransaction(Base):
    __tablename__ = "investigation_transactions"
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), primary_key=True)
    transaction_id: Mapped[str] = mapped_column(ForeignKey("transactions.id", ondelete="CASCADE"), primary_key=True)
    added_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class Note(Base):
    __tablename__ = "notes"
    id: Mapped[int] = mapped_column(primary_key=True)
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    author: Mapped[str] = mapped_column(String(80))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class InvestigationEvent(Base):
    __tablename__ = "investigation_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(30))
    detail: Mapped[str] = mapped_column(Text)
    author: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class Report(Base):
    __tablename__ = "reports"
    id: Mapped[str] = mapped_column(String(30), primary_key=True)
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    filename: Mapped[str] = mapped_column(String(120))
    sha256: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int] = mapped_column()
    pages: Mapped[int] = mapped_column(default=0)
    created_by: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
