"""Serving the web app from the API, and the configurable password."""
import os
import subprocess
import sys

from app import config, seed
from app.config import DEMO_EMAIL, DEMO_PASSWORD
from app.database import SessionLocal


def test_web_app_is_served_without_hiding_the_api(client):
    for path in ("/", "/network", "/accounts/ACC-1"):
        r = client.get(path)
        assert r.status_code == 200 and "app shell" in r.text and r.headers["cache-control"] == "no-cache"
    assert "immutable" in client.get("/assets/a.js").headers["cache-control"]
    assert client.get("/assets/gone.js").status_code == 404
    missing = client.get("/api/nope")
    assert missing.status_code == 404 and missing.headers["content-type"] == "application/json"
    assert client.get("/api/health").json() == {"status": "ok"}


def test_files_outside_the_web_folder_are_not_served(client):
    for path in ("/%2e%2e/muletrace.db", "/..%2fmuletrace.db", "/..%5cmuletrace.db"):
        assert not client.get(path).content.startswith(b"SQLite")


def test_changed_password_replaces_the_old_one_and_ends_sessions(client, monkeypatch):
    def login(password):
        return client.post("/api/auth/login", json=dict(email=DEMO_EMAIL, password=password))

    monkeypatch.setattr(seed, "DEMO_PASSWORD", "a-new-private-password")
    with SessionLocal() as db:
        seed.initialise(db)
    assert client.get("/api/auth/me").status_code == 401
    assert login(DEMO_PASSWORD).status_code == 401
    assert login("a-new-private-password").status_code == 200


def test_hosted_copy_refuses_the_public_password():
    def start(password):
        env = os.environ | {"MULETRACE_HOSTED": "1", "MULETRACE_DEMO_PASSWORD": password}
        return subprocess.run([sys.executable, "-c", "import app.config"], env=env, capture_output=True, text=True)

    for bad in ("", "MuleTrace@2026", "short"):
        assert "MULETRACE_DEMO_PASSWORD" in start(bad).stderr
    assert start("a-new-private-password").returncode == 0


def test_login_details_are_shared_only_when_prefill_is_on(client, monkeypatch):
    monkeypatch.setattr(config, "PREFILL_LOGIN", False)
    assert client.get("/api/auth/demo").json() == {"email": "", "password": ""}
    monkeypatch.setattr(config, "PREFILL_LOGIN", True)
    assert client.get("/api/auth/demo").json() == {"email": DEMO_EMAIL, "password": DEMO_PASSWORD}
