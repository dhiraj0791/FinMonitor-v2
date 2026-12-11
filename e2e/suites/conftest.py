"""Shared isolated FastAPI TestClient harness for FinMonitor 300-case pytest suites."""
from __future__ import annotations

import os
import sys
import tempfile
import uuid
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

_run_dir = Path(tempfile.mkdtemp(prefix="finmonitor-suite-"))
os.environ["DATABASE_URL"] = f"sqlite:///{(_run_dir / 'suite.db').as_posix()}"
os.environ["USER_MODELS_DIR"] = str(_run_dir / "models")
os.environ["UPLOADS_DIR"] = str(_run_dir / "uploads")
os.environ["SECRET_KEY"] = "ci-suite-secret-key-minimum-32-bytes-long"
os.environ["ENVIRONMENT"] = "test"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["PASSWORD_SCRYPT_P"] = "1"
os.environ["SMTP_HOST"] = ""
os.environ["EMAIL_VERIFICATION_REQUIRED"] = "false"
os.environ["PREDICTION_TRAINING"] = "inline"

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

import app.models  # noqa: E402,F401
from app.core.database import Base, engine, init_db  # noqa: E402
from app.core.rate_limit import reset as reset_rate_limits  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _suite_db() -> None:
    Base.metadata.drop_all(engine)
    with engine.begin() as conn:
        conn.execute(text("DROP TABLE IF EXISTS alembic_version"))
    init_db()


@pytest.fixture(autouse=True)
def _clear_rate_limits() -> None:
    reset_rate_limits()


@pytest.fixture(scope="session")
def api_client() -> TestClient:
    with TestClient(app) as tc:
        yield tc


@pytest.fixture(scope="session")
def primary_user(api_client: TestClient) -> dict[str, str]:
    uid = uuid.uuid4().hex[:10]
    email = f"suite_{uid}@example.com"
    username = f"su_{uid}"
    password = "SuitePassword123!"
    reg = api_client.post(
        "/api/auth/register",
        json={
            "first_name": "Suite",
            "last_name": "Primary",
            "email": email,
            "username": username,
            "password": password,
        },
    )
    assert reg.status_code == 201, reg.text
    tok = api_client.post("/api/auth/login", json={"email": username, "password": password})
    assert tok.status_code == 200, tok.text
    return {"email": email, "username": username, "password": password, "token": tok.json()["access_token"]}


@pytest.fixture(scope="session")
def secondary_user(api_client: TestClient) -> dict[str, str]:
    uid = uuid.uuid4().hex[:10]
    email = f"sec_{uid}@example.com"
    username = f"sc_{uid}"
    password = "SuitePassword123!"
    reg = api_client.post(
        "/api/auth/register",
        json={
            "first_name": "Suite",
            "last_name": "Secondary",
            "email": email,
            "username": username,
            "password": password,
        },
    )
    assert reg.status_code == 201, reg.text
    tok = api_client.post("/api/auth/login", json={"email": username, "password": password})
    assert tok.status_code == 200, tok.text
    return {"email": email, "username": username, "password": password, "token": tok.json()["access_token"]}
