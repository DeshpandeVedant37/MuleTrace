"""Tunable detection parameters. Persisted in the database and editable in Settings."""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class DetectionConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rapid_window_minutes: int = Field(60, ge=5, le=720, title="Rapid onward window",
                                      description="Minutes after a receipt within which outgoing value counts as onward movement.")
    fan_in_min_senders: int = Field(4, ge=3, le=20, title="Fan-in senders",
                                    description="First-time senders within 24 hours needed to raise a fan-in signal.")
    split_min_receivers: int = Field(3, ge=2, le=15, title="Split receivers",
                                     description="Distinct receivers within 6 hours needed to call an outflow a split.")
    consolidation_min_senders: int = Field(2, ge=2, le=15, title="Converging senders",
                                           description="Senders with a common upstream source needed to call it consolidation.")
    dormancy_days: int = Field(45, ge=14, le=80, title="Dormancy period",
                               description="Days without activity before a sudden restart is notable.")
    alert_threshold: int = Field(45, ge=20, le=90, title="Alert threshold",
                                 description="Account risk score at which an alert is raised.")
    network_threshold: int = Field(40, ge=20, le=90, title="Network threshold",
                                   description="Account risk score needed to be counted inside a high-risk network.")


BANDS = [(75, "Critical"), (50, "High"), (25, "Elevated"), (0, "Low")]


def band(score: float) -> str:
    return next(name for floor, name in BANDS if score >= floor)
