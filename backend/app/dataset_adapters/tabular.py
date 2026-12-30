"""Adapters for tabular ledgers: MuleTrace CSV, PaySim and IEEE-CIS."""
from __future__ import annotations

from datetime import datetime, timedelta

import pandas as pd

from .base import CanonicalDataset, DatasetError


def _read(stream, required: list[str], nrows: int, name: str) -> pd.DataFrame:
    try:
        df = pd.read_csv(stream, nrows=nrows, low_memory=False)
    except Exception as exc:  # malformed upload
        raise DatasetError(f"Could not read the {name} file as CSV: {exc}") from exc
    df.columns = [str(c).strip() for c in df.columns]
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise DatasetError(f"This does not look like {name}. Missing columns: {', '.join(missing)}.")
    if df.empty:
        raise DatasetError(f"The {name} file has no rows.")
    return df


def _amounts(df: pd.DataFrame, column: str) -> pd.DataFrame:
    df = df.assign(**{column: pd.to_numeric(df[column], errors="coerce")})
    return df[(df[column] > 0) & (df[column] < 1e13)]


def _party(id_, name, kind, type_) -> dict:
    return dict(id=id_, holder_name=name, kind=kind, account_type=type_, bank="", city="", opened_at=None, is_synthetic=False)


class CsvAdapter:
    key, title = "csv", "MuleTrace CSV"

    def load(self, stream, max_rows: int, anchor: datetime, secondary=None) -> CanonicalDataset:
        df = _amounts(_read(stream, ["sender_id", "receiver_id", "amount", "timestamp"], max_rows, "MuleTrace CSV"), "amount")
        stamps = pd.to_datetime(df["timestamp"], errors="coerce", format="mixed")
        if getattr(stamps.dt, "tz", None) is not None:
            stamps = stamps.dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
        df = df.assign(timestamp=stamps).dropna(subset=["timestamp", "sender_id", "receiver_id"])
        df = df.assign(sender_id=df["sender_id"].astype(str).str[:40], receiver_id=df["receiver_id"].astype(str).str[:40])
        df = df[df["sender_id"] != df["receiver_id"]]
        if df.empty:
            raise DatasetError("No usable rows: check amounts, timestamps and that sender and receiver differ.")
        ids = sorted(set(df["sender_id"]) | set(df["receiver_id"]))
        types = df["type"].fillna("OTHER").astype(str).str[:20] if "type" in df else pd.Series("OTHER", index=df.index)
        txns = [dict(id=f"TXN-{i:06d}", sender_id=s, receiver_id=r, amount=round(float(a), 2), timestamp=t.to_pydatetime(),
                     txn_type=k, status="Settled", narration="", is_synthetic=False)
                for i, (s, r, a, t, k) in enumerate(zip(df["sender_id"], df["receiver_id"], df["amount"], df["timestamp"], types), 1)]
        return CanonicalDataset("Imported ledger", "INR", [_party(i, i, "bank_account", "Imported") for i in ids], txns,
                                notes=["Imported from a MuleTrace CSV. No identifiers were supplied, so shared-device signals are unavailable."])


class PaySimAdapter:
    """PaySim: simulated mobile-money transfers. `step` is an hour index; currency is unspecified."""

    key, title = "paysim", "PaySim"
    TYPES = {"CASH_IN": "CASH_IN", "CASH_OUT": "CASH_OUT", "DEBIT": "DEBIT", "PAYMENT": "PAYMENT", "TRANSFER": "TRANSFER"}

    def load(self, stream, max_rows: int, anchor: datetime, secondary=None) -> CanonicalDataset:
        df = _read(stream, ["step", "type", "amount", "nameOrig", "nameDest", "isFraud"], max(max_rows * 40, 100_000), "PaySim")
        df = _amounts(df, "amount").dropna(subset=["step", "nameOrig", "nameDest"])
        df = df.assign(step=pd.to_numeric(df["step"], errors="coerce")).dropna(subset=["step"])
        if df.empty:
            raise DatasetError("No usable PaySim rows were found.")
        # Most PaySim originators appear once. Keep fraud rows and the busiest destinations so structure survives sampling.
        rank = df["nameDest"].map(df["nameDest"].value_counts())
        df = df.assign(_rank=rank + df["isFraud"].astype(int) * 1e6).sort_values("_rank", ascending=False, kind="stable").head(max_rows).sort_values("step", kind="stable")
        start = anchor - timedelta(hours=int(df["step"].max()) + 1)
        accounts, txns, truth = {}, [], {}
        for i, row in enumerate(df.itertuples(index=False), 1):
            origin, dest = str(row.nameOrig), str(row.nameDest)
            for p in (origin, dest):
                merchant = p.startswith("M")
                accounts[p] = _party(p, p, "merchant" if merchant else "bank_account", "Merchant" if merchant else "Mobile money")
            sender, receiver = (dest, origin) if row.type == "CASH_IN" else (origin, dest)  # cash-in credits the originator
            if sender == receiver:
                continue
            txns.append(dict(id=f"PS-{i:06d}", sender_id=sender, receiver_id=receiver, amount=round(float(row.amount), 2),
                             timestamp=start + timedelta(hours=int(row.step), seconds=i % 3600), txn_type=self.TYPES.get(row.type, "OTHER"),
                             status="Settled", narration="", is_synthetic=False))
            for p in (origin, dest):
                truth[p] = "suspicious" if int(row.isFraud) else truth.get(p, "legitimate")
        return CanonicalDataset("PaySim sample", "units", list(accounts.values()), txns,
                                ground_truth=[dict(account_id=a, label=l, scenario="PaySim isFraud") for a, l in truth.items()],
                                notes=["PaySim is a simulation of mobile-money logs with no stated currency.",
                                       "Time resolution is one hour. Sub-hour ordering is by row, so rapid-transfer timings are approximate.",
                                       "The sample keeps labelled fraud and the busiest destinations; it is not representative of base rates."])


class IeeeCisAdapter:
    """IEEE-CIS: card payments. There are no account-to-account transfers in this source."""

    key, title = "ieee_cis", "IEEE-CIS Fraud Detection"

    def load(self, stream, max_rows: int, anchor: datetime, secondary=None) -> CanonicalDataset:
        df = _read(stream, ["TransactionID", "TransactionDT", "TransactionAmt", "ProductCD", "card1", "isFraud"], max(max_rows * 10, 50_000), "IEEE-CIS train_transaction")
        df = _amounts(df, "TransactionAmt").assign(TransactionDT=lambda d: pd.to_numeric(d["TransactionDT"], errors="coerce")).dropna(subset=["TransactionDT", "card1"])
        cols = [c for c in ("card1", "card2", "card3", "card5", "addr1") if c in df]
        df["_payer"] = "CARD-" + df[cols].astype("string").fillna("x").apply(lambda c: c.str.replace(r"\.0$", "", regex=True)).agg("-".join, axis=1).str[:35]
        counts = df["_payer"].map(df["_payer"].value_counts())
        df = df.assign(_n=counts).sort_values("_n", ascending=False, kind="stable").head(max_rows).sort_values("TransactionDT", kind="stable")
        if df.empty:
            raise DatasetError("No usable IEEE-CIS rows were found.")
        devices = {}
        if secondary is not None:
            ident = _read(secondary, ["TransactionID"], 200_000, "IEEE-CIS train_identity")
            if "DeviceType" in ident:
                devices = ident.dropna(subset=["DeviceType"]).set_index("TransactionID")["DeviceType"].to_dict()
        start = anchor - timedelta(seconds=int(df["TransactionDT"].max()) + 60)
        accounts, txns, truth = {}, [], {}
        for row in df[["TransactionID", "TransactionDT", "TransactionAmt", "ProductCD", "isFraud", "_payer"]].itertuples(index=False, name=None):
            tid, dt, amount, product, fraud, payer = row
            shop = f"PRODUCT-{product}"
            accounts[payer] = _party(payer, payer[5:], "bank_account", "Card profile (surrogate)")
            accounts[shop] = _party(shop, f"Product group {product}", "merchant", "Product code")
            txns.append(dict(id=f"IE-{int(tid)}", sender_id=payer, receiver_id=shop, amount=round(float(amount), 2),
                             timestamp=start + timedelta(seconds=int(dt)), txn_type="CARD", status="Settled",
                             narration=f"Device type: {devices[tid]}" if tid in devices else "", is_synthetic=False))
            truth[payer] = "suspicious" if int(fraud) else truth.get(payer, "legitimate")
        return CanonicalDataset("IEEE-CIS sample", "USD", list(accounts.values()), txns,
                                ground_truth=[dict(account_id=a, label=l, scenario="IEEE-CIS isFraud") for a, l in truth.items()],
                                notes=["Payers are surrogate card profiles built from card1-card5 and addr1; the source has no account identifiers.",
                                       "Receivers are product groups, so money trails stop after one hop.",
                                       "DeviceInfo names a device model, not a device, so it is never used as a shared-device link."])
