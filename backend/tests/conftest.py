import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def tmp_path():
    # Own temp dir instead of pytest's (a stale, unreadable pytest-of-<user> dir breaks tmp_path on some machines).
    with tempfile.TemporaryDirectory(prefix="cme-test-") as d:
        yield Path(d)


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(":memory:", photos_dir=tmp_path / "photos")) as c:
        yield c
