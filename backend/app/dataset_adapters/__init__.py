from .base import CanonicalDataset, DatasetError
from .elliptic import EllipticAdapter
from .synthetic import SyntheticAdapter
from .tabular import CsvAdapter, IeeeCisAdapter, PaySimAdapter

LEDGER_ADAPTERS = {a.key: a for a in (CsvAdapter(), PaySimAdapter(), IeeeCisAdapter())}
__all__ = ["LEDGER_ADAPTERS", "CanonicalDataset", "DatasetError", "EllipticAdapter", "SyntheticAdapter"]
