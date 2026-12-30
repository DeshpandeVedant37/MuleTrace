from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import timedelta

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import SESSION_HOURS, now_ist
from .database import get_db
from .models import SessionToken, User

bearer = HTTPBearer(auto_error=False)
_ROUNDS = 240_000


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    return f"{salt}${hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), _ROUNDS).hex()}"


def verify_password(password: str, stored: str) -> bool:
    return hmac.compare_digest(hash_password(password, stored.split("$")[0]), stored)


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def open_session(db: Session, user: User) -> str:
    token = secrets.token_urlsafe(32)
    db.query(SessionToken).filter(SessionToken.expires_at < now_ist()).delete()
    db.add(SessionToken(token_hash=_digest(token), user_id=user.id, expires_at=now_ist() + timedelta(hours=SESSION_HOURS)))
    db.commit()
    return token


def close_session(db: Session, token: str) -> None:
    db.query(SessionToken).filter(SessionToken.token_hash == _digest(token)).delete()
    db.commit()


def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> User:
    session = db.get(SessionToken, _digest(credentials.credentials)) if credentials else None
    user = db.get(User, session.user_id) if session and session.expires_at > now_ist() else None
    if user is None:
        raise HTTPException(401, "Your session has ended. Sign in again.")
    return user
