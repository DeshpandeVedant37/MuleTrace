"""Statistical anomaly detection. This is the only machine-learning component.

An Isolation Forest scores how unusual an account's behaviour is relative to the
other accounts in the same dataset. Unusual is not the same as unlawful.
"""
from __future__ import annotations

import numpy as np
from sklearn.ensemble import IsolationForest

from .transaction_engine import Activity

FEATURES = {
    "in_count": "incoming transfer count", "out_count": "outgoing transfer count",
    "in_amount": "incoming value", "out_amount": "outgoing value",
    "unique_senders": "distinct senders", "unique_receivers": "distinct receivers",
    "night_share": "share of activity at night", "peak_day_count": "busiest-day transfer count",
    "peak_day_value": "busiest-day value", "rapid_value_share": "share of value moved on rapidly",
}
LOGGED = {"in_count", "out_count", "in_amount", "out_amount", "unique_senders", "unique_receivers", "peak_day_count", "peak_day_value"}
MIN_POPULATION = 20


def detect(acts: dict[str, Activity], kinds: dict[str, str]) -> dict[str, dict]:
    ids = [a for a, act in acts.items() if kinds[a] == "bank_account" and len(act.inflow) + len(act.outflow) >= 3]
    if len(ids) < MIN_POPULATION:
        return {}
    matrix = np.array([[np.log1p(acts[a].features[f]) if f in LOGGED else acts[a].features[f] for f in FEATURES] for a in ids])
    centre = np.median(matrix, axis=0)
    mad = np.median(np.abs(matrix - centre), axis=0) * 1.4826
    spread = np.where(mad > 0.05, mad, np.maximum(matrix.std(axis=0), 0.05))
    z = (matrix - centre) / spread

    model = IsolationForest(n_estimators=200, random_state=7).fit(z)
    raw = -model.score_samples(z)
    percentile = raw.argsort().argsort() / (len(ids) - 1)
    names = list(FEATURES)
    peak = names.index("peak_day_value")
    result = {}
    for i, account in enumerate(ids):
        top = sorted(range(len(names)), key=lambda j: -abs(z[i, j]))[:3]
        result[account] = dict(
            isolation=round(float(raw[i]), 4), percentile=round(float(percentile[i]), 4), peak_value_z=round(float(z[i, peak]), 2),
            drivers=[dict(feature=FEATURES[names[j]], z=round(float(z[i, j]), 1), value=round(float(acts[account].features[names[j]]), 2)) for j in top])
    return result
