import time
from pathlib import Path

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from tests.conftest import TOKEN, auth_header


def test_websocket_requires_auth_and_emits_project_events(
    client: TestClient, tmp_path: Path
) -> None:
    folder = tmp_path / "watched"
    folder.mkdir()
    with client.websocket_connect("/api/v1/events") as websocket:
        websocket.send_json({"type": "auth", "token": TOKEN})
        hello = websocket.receive_json()
        assert hello["type"] == "hello"
        assert hello["payload"]["service"] == "harbor-backend"

        created = client.post(
            "/api/v1/projects",
            headers=auth_header(),
            json={"rootPath": str(folder)},
        )
        assert created.status_code == 201
        event = websocket.receive_json()
        assert event["type"] == "project.upserted"
        assert event["payload"]["id"] == created.json()["id"]

        client.delete(f"/api/v1/projects/{created.json()['id']}", headers=auth_header())
        removed = websocket.receive_json()
        assert removed["type"] == "project.removed"
        assert removed["payload"]["id"] == created.json()["id"]


def test_websocket_rejects_bad_token(client: TestClient) -> None:
    with client.websocket_connect("/api/v1/events") as websocket:
        websocket.send_json({"type": "auth", "token": "wrong"})
        message = websocket.receive_json()
        assert message["type"] == "error"
        assert message["payload"]["code"] == "unauthorized"
        with pytest_disconnect():
            websocket.receive_json()


def test_websocket_closes_without_auth(client: TestClient) -> None:
    with client.websocket_connect("/api/v1/events") as websocket:
        started = time.monotonic()
        with pytest_disconnect():
            websocket.receive_json()
        assert time.monotonic() - started < 3


def test_heartbeat(client: TestClient) -> None:
    with client.websocket_connect("/api/v1/events") as websocket:
        websocket.send_json({"type": "auth", "token": TOKEN})
        assert websocket.receive_json()["type"] == "hello"
        assert websocket.receive_json()["type"] == "heartbeat"


class pytest_disconnect:
    def __enter__(self) -> None:
        return None

    def __exit__(self, exc_type, exc, tb) -> bool:  # type: ignore[no-untyped-def]
        if exc_type is None:
            raise AssertionError("Expected the websocket to disconnect.")
        return issubclass(exc_type, WebSocketDisconnect)
