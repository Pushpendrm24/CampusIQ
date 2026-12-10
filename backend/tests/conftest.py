"""Test configuration.

A temporary data directory and SQLite database are configured *before* the
application modules are imported, so the test suite never touches the real
``data/campiq.db`` file or the user's backups.
"""

from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path

TEST_ROOT = Path(tempfile.mkdtemp(prefix="campiq-tests-"))
os.environ["CAMPIQ_DATA_DIR"] = str(TEST_ROOT / "data")
os.environ["CAMPIQ_DATABASE_URL"] = f"sqlite:///{TEST_ROOT / 'data' / 'campiq.db'}"
os.environ["CAMPIQ_ENVIRONMENT"] = "test"
os.environ["CAMPIQ_ADMIN_USERNAME"] = "test-owner"
os.environ["CAMPIQ_ADMIN_PASSWORD"] = "test-password-not-for-production"
os.environ["CAMPIQ_COOKIE_SECURE"] = "false"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as test_client:
        response = test_client.post(
            "/api/auth/login",
            json={"username": "test-owner", "password": "test-password-not-for-production"},
        )
        assert response.status_code == 200, response.text
        test_client.headers.update({"X-CSRF-Token": response.json()["csrf_token"]})
        yield test_client
    shutil.rmtree(TEST_ROOT, ignore_errors=True)


@pytest.fixture
def public_client():
    with TestClient(app) as test_client:
        yield test_client


def pytest_sessionfinish(session, exitstatus):  # noqa: ARG001
    """Best-effort cleanup even if a test aborts before the fixture teardown."""
    shutil.rmtree(TEST_ROOT, ignore_errors=True)
