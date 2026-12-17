from pathlib import Path

from fastapi.testclient import TestClient
from tests.conftest import TOKEN, auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings


def test_open_list_touch_and_delete(client: TestClient, tmp_path: Path) -> None:
    project = tmp_path / "demo"
    project.mkdir()
    (project / "README.md").write_text("hello", encoding="utf-8")

    created = client.post(
        "/api/v1/projects",
        headers=auth_header(),
        json={"rootPath": str(project)},
    )
    assert created.status_code == 201
    body = created.json()
    assert body["name"] == "demo"
    assert body["rootPath"] == str(project.resolve())
    assert body["available"] is True
    assert body["createdAt"].endswith("Z")
    project_id = body["id"]

    again = client.post(
        "/api/v1/projects",
        headers=auth_header(),
        json={"rootPath": str(project)},
    )
    assert again.status_code == 200
    assert again.json()["id"] == project_id

    listed = client.get("/api/v1/projects", headers=auth_header())
    assert listed.status_code == 200
    assert [item["id"] for item in listed.json()["projects"]] == [project_id]

    touched = client.post(f"/api/v1/projects/{project_id}/touch", headers=auth_header())
    assert touched.status_code == 200
    assert touched.json()["lastOpenedAt"] >= body["lastOpenedAt"]

    missing = client.get(
        "/api/v1/projects/00000000-0000-0000-0000-000000000000",
        headers=auth_header(),
    )
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "project_not_found"

    deleted = client.delete(f"/api/v1/projects/{project_id}", headers=auth_header())
    assert deleted.status_code == 204
    assert client.get("/api/v1/projects", headers=auth_header()).json()["projects"] == []


def test_rejects_file_relative_and_missing_paths(client: TestClient, tmp_path: Path) -> None:
    file_path = tmp_path / "notes.txt"
    file_path.write_text("x", encoding="utf-8")
    file_response = client.post(
        "/api/v1/projects",
        headers=auth_header(),
        json={"rootPath": str(file_path)},
    )
    assert file_response.status_code == 400
    assert file_response.json()["error"]["code"] == "invalid_path"

    relative = client.post(
        "/api/v1/projects",
        headers=auth_header(),
        json={"rootPath": "relative/path"},
    )
    assert relative.status_code == 400

    missing = client.post(
        "/api/v1/projects",
        headers=auth_header(),
        json={"rootPath": str(tmp_path / "nope")},
    )
    assert missing.status_code == 400


def test_invalid_id_and_body(client: TestClient) -> None:
    bad_id = client.delete("/api/v1/projects/not-a-uuid", headers=auth_header())
    assert bad_id.status_code == 400
    assert bad_id.json()["error"]["code"] == "invalid_request"

    bad_body = client.post("/api/v1/projects", headers=auth_header(), json={})
    assert bad_body.status_code == 400
    assert bad_body.json()["error"]["code"] == "invalid_request"


def test_recent_order_and_unavailable(client: TestClient, tmp_path: Path) -> None:
    first = tmp_path / "first"
    second = tmp_path / "second"
    first.mkdir()
    second.mkdir()
    client.post("/api/v1/projects", headers=auth_header(), json={"rootPath": str(first)})
    client.post("/api/v1/projects", headers=auth_header(), json={"rootPath": str(second)})
    names = [
        item["name"]
        for item in client.get("/api/v1/projects", headers=auth_header()).json()["projects"]
    ]
    assert names == ["second", "first"]

    first.rmdir()
    listed = client.get("/api/v1/projects", headers=auth_header()).json()["projects"]
    by_name = {item["name"]: item for item in listed}
    assert by_name["first"]["available"] is False
    assert by_name["second"]["available"] is True


def test_prune_keeps_newest(tmp_path: Path) -> None:
    data = tmp_path / "data"
    data.mkdir()
    app = create_app(Settings(data_dir=data, token=TOKEN, max_projects=2, log_level="WARNING"))
    with TestClient(app) as client:
        ids: list[str] = []
        for name in ("one", "two", "three"):
            folder = tmp_path / name
            folder.mkdir()
            response = client.post(
                "/api/v1/projects",
                headers=auth_header(),
                json={"rootPath": str(folder)},
            )
            ids.append(response.json()["id"])
        kept = [
            item["name"]
            for item in client.get("/api/v1/projects", headers=auth_header()).json()["projects"]
        ]
        assert kept == ["three", "two"]
