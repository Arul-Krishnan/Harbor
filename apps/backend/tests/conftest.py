from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from harbor_backend.app import create_app
from harbor_backend.config import Settings

TOKEN = "test-token"


@pytest.fixture
def data_dir(tmp_path: Path) -> Path:
    path = tmp_path / "data"
    path.mkdir()
    return path


@pytest.fixture
def settings(data_dir: Path) -> Settings:
    return Settings(
        data_dir=data_dir,
        token=TOKEN,
        heartbeat_seconds=0.05,
        auth_timeout_seconds=0.4,
        max_projects=50,
        log_level="WARNING",
    )


@pytest.fixture
def app(settings: Settings) -> FastAPI:
    return create_app(settings)


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


def auth_header() -> dict[str, str]:
    return {"Authorization": f"Bearer {TOKEN}"}
