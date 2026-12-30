"""Canonical dataset contract shared by every adapter.

Each public dataset has its own schema and purpose, so adapters are never merged.
An adapter turns ONE source into a CanonicalDataset, or, where the source has no
account concept (Elliptic), into a structural graph summary instead.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import IO, Protocol


class DatasetError(ValueError):
    """Raised when a source file cannot be mapped honestly to the canonical schema."""


@dataclass
class CanonicalDataset:
    name: str
    currency: str
    accounts: list[dict]
    transactions: list[dict]
    identifiers: list[dict] = field(default_factory=list)
    links: list[dict] = field(default_factory=list)
    ground_truth: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


class DatasetAdapter(Protocol):
    key: str
    title: str

    def load(self, stream: IO, max_rows: int, anchor: datetime) -> CanonicalDataset: ...
