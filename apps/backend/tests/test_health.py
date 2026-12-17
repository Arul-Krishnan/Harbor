from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.config import Settings


def test_health_requires_token(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_health_ok(client: TestClient) -> None:
    response = client.get("/api/v1/health", headers=auth_header())
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "harbor-backend"
    assert body["phase"] == 1
    assert body["offlineCapable"] is True
    assert body["database"] == "ok"
    assert body["bindHost"] == "127.0.0.1"
    assert body["uptimeSeconds"] >= 0
    assert response.headers["x-harbor-phase"] == "1"


def test_wrong_token_rejected(client: TestClient) -> None:
    response = client.get("/api/v1/health", headers={"Authorization": "Bearer nope"})
    assert response.status_code == 401


def test_meta(client: TestClient, settings: Settings) -> None:
    response = client.get("/api/v1/meta", headers=auth_header())
    assert response.status_code == 200
    body = response.json()
    assert body["dataDir"] == str(settings.data_dir)
    assert body["phase"] == 1
    features = {item["id"]: item for item in body["networkRequired"]}
    assert set(features) == {"model-download", "vulnerability-db-update"}
    assert features["model-download"]["implemented"] is True
    assert features["vulnerability-db-update"]["implemented"] is False
