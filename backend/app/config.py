"""Application configuration. Every value can be overridden by environment variable."""
from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.getenv("MULETRACE_DATA_DIR", BASE_DIR / "data"))
REPORT_DIR = DATA_DIR / "reports"

# Swap for a PostgreSQL URL without touching the rest of the code.
DATABASE_URL = os.getenv("MULETRACE_DATABASE_URL", f"sqlite:///{(DATA_DIR / 'muletrace.db').as_posix()}")

CORS_ORIGINS = os.getenv(
    "MULETRACE_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
).split(",")

SESSION_HOURS = int(os.getenv("MULETRACE_SESSION_HOURS", "12"))

DEMO_EMAIL = "analyst@muletrace.demo"
DEMO_PASSWORD = "MuleTrace@2026"
DEMO_NAME = "Demo Analyst"

# All timestamps are stored as naive India Standard Time and serialised with +05:30.
IST = timezone(timedelta(hours=5, minutes=30))


def now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None, microsecond=0)


def iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.replace(microsecond=0, tzinfo=None).isoformat() + "+05:30"
