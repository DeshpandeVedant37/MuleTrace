from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..intelligence.pipeline import Analysis, current


def analysis(db: Session = Depends(get_db)) -> Analysis:
    return current(db)


def known_account(a: Analysis, account_id: str) -> str:
    if account_id not in a.accounts:
        raise HTTPException(404, f"Account {account_id} is not in the ledger.")
    return account_id
