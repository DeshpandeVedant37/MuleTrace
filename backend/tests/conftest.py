"""Each pytest process gets its own temporary database, so files can run in parallel."""
import atexit
import os
import shutil
import tempfile

_dir = tempfile.mkdtemp(prefix="muletrace-test-")
os.environ["MULETRACE_DATA_DIR"] = _dir
os.environ.pop("MULETRACE_DATABASE_URL", None)

import pytest
from fastapi.testclient import TestClient

from app.config import DEMO_EMAIL, DEMO_PASSWORD


@pytest.fixture(scope="module")
def client():
    from app.main import app

    with TestClient(app) as c:
        token = c.post("/api/auth/login", json=dict(email=DEMO_EMAIL, password=DEMO_PASSWORD)).json()["token"]
        c.headers["Authorization"] = f"Bearer {token}"
        assert c.post("/api/demo/reset").status_code == 200
        yield c


@atexit.register
def _clean():
    from app.database import engine

    engine.dispose()
    shutil.rmtree(_dir, ignore_errors=True)
