from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..models import User
from ..security import bearer, close_session, current_user, open_session, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


class Login(BaseModel):
    email: str = Field(max_length=120)
    password: str = Field(max_length=200)


def profile(user: User) -> dict:
    return dict(email=user.email, name=user.name, role=user.role)


@router.post("/login")
def login(body: Login, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(401, "That email and password do not match an analyst account.")
    return dict(token=open_session(db, user), user=profile(user))


@router.get("/demo")
def demo():
    """Details for the login form. The password is only included when pre-filling is switched on."""
    return dict(email=config.DEMO_EMAIL, password=config.DEMO_PASSWORD) if config.PREFILL_LOGIN else dict(email="", password="")


@router.get("/me")
def me(user: User = Depends(current_user)):
    return profile(user)


@router.post("/logout", status_code=204)
def logout(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)):
    if credentials:
        close_session(db, credentials.credentials)
