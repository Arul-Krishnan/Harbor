import shutil
from pathlib import Path
from typing import cast

from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings

NOTES = Path(__file__).resolve().parents[3] / "samples" / "notes-api"
SPRING = Path(__file__).resolve().parents[3] / "samples" / "spring-notes"


def test_chat_modes_respect_writes_and_revert(tmp_path: Path) -> None:
    root = tmp_path / "repo"
    root.mkdir()
    (root / "README.md").write_text("old\n", encoding="utf-8")
    with _client(tmp_path / "data") as client:
        asked = _chat(client, root, "ask", "What stays local?")
        assert asked["wroteFiles"] is False
        assert asked["status"] == "read-only"
        edited = _chat(client, root, "edit", "Replace the first line.")
        assert "Harbor local edit" in (root / "README.md").read_text(encoding="utf-8")
        assert edited["diff"]
        reverted = client.post(f"/api/v1/chat/{edited['id']}/revert", headers=auth_header())
        assert reverted.status_code == 200
        assert (root / "README.md").read_text(encoding="utf-8") == "old\n"
        proposed = _chat(client, root, "agent", "Add a note file.")
        assert not (root / "AGENT.md").exists()
        assert proposed["status"] == "waiting-approval"
        applied = client.post(
            f"/api/v1/chat/{proposed['id']}/apply",
            headers=auth_header(),
            json={"approved": True},
        )
        assert applied.status_code == 200
        assert (root / "AGENT.md").read_text(encoding="utf-8") == "Approved later.\n"
        reviewed = _chat(client, root, "review", "Look only.")
        assert reviewed["wroteFiles"] is False


def test_router_uses_catalog_assignments_and_override(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        simple = client.post(
            "/api/v1/models/route",
            headers=auth_header(),
            json={"task": "list files"},
        )
        coding = client.post(
            "/api/v1/models/route",
            headers=auth_header(),
            json={"task": "implement a patch"},
        )
        saved = client.put(
            "/api/v1/models/assignments",
            headers=auth_header(),
            json={
                "scope": "project:notes",
                "role": "backend",
                "modelId": "qwen3-0.6b",
                "quantization": "Q8_0",
                "mode": "fixed",
            },
        )
        chosen = client.post(
            "/api/v1/models/route",
            headers=auth_header(),
            json={"task": "implement a patch", "role": "backend", "project": "notes"},
        )
        blocked = client.post(
            "/api/v1/models/route",
            headers=auth_header(),
            json={"task": "list files", "modelId": "not-a-catalog-model"},
        )
    assert simple.json()["modelId"] == "qwen3-0.6b"
    assert simple.json()["category"] == "lightweight"
    assert coding.json()["modelId"] == "qwen2.5-coder-7b-instruct"
    assert saved.status_code == 200
    assert chosen.json()["reason"] == "project:notes"
    assert chosen.json()["modelId"] == "qwen3-0.6b"
    assert blocked.status_code == 400


def test_delivery_loop_rejects_then_waits_for_the_user(tmp_path: Path) -> None:
    project = tmp_path / "notes-api"
    shutil.copytree(NOTES, project)
    with _client(tmp_path / "data") as client:
        started = client.post(
            "/api/v1/workflows/loop",
            headers=auth_header(),
            json={"root": str(project)},
        )
        assert started.status_code == 200
        body = started.json()
        names = [stage["stage"] for stage in body["stages"]]
        assert names[:4] == ["pm", "architect", "dev", "review"]
        assert "lead" in names
        assert "bug-fix" in names
        assert "re-review" in names
        assert body["status"] == "waiting-for-user"
        assert body["applied"] is False
        assert not (project / "FIX.md").exists()
        approved = client.post(
            f"/api/v1/workflows/loop/{body['id']}/approve",
            headers=auth_header(),
            json={"approved": True},
        )
    assert approved.status_code == 200
    assert (project / "FIX.md").read_text(encoding="utf-8") == "Restart keeps the notes.\n"


def test_usage_and_architecture(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        usage = client.get("/api/v1/usage", headers=auth_header())
        shape = client.post(
            "/api/v1/architecture",
            headers=auth_header(),
            json={"root": str(NOTES)},
        )
    assert usage.status_code == 200
    assert "promptTokens" in usage.json()
    assert "No engine has reported" in usage.json()["message"]
    assert shape.status_code == 200
    languages = {item["language"] for item in shape.json()["languages"]}
    assert "python" in languages
    assert shape.json()["dependencies"]["edges"]


def test_spring_sample_skips_missing_bytecode_scanners(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.post(
            "/api/v1/scanners/run",
            headers=auth_header(),
            json={"root": str(SPRING), "scanners": ["spotbugs", "dependency-check", "eslint"]},
        )
    assert response.status_code == 200
    statuses = {row["scanner"]: row["status"] for row in response.json()["results"]}
    assert statuses["SpotBugs"] == "skipped"
    assert statuses["OWASP Dependency-Check"] == "skipped"


def _client(data_dir: Path) -> TestClient:
    settings = Settings(data_dir=data_dir, token="test-token", provider="fake", embedder="fake")
    return TestClient(create_app(settings))


def _chat(client: TestClient, root: Path, mode: str, prompt: str) -> dict[str, object]:
    response = client.post(
        "/api/v1/chat",
        headers=auth_header(),
        json={"root": str(root), "mode": mode, "prompt": prompt},
    )
    assert response.status_code == 200
    body = response.json()
    assert isinstance(body, dict)
    return cast(dict[str, object], body)
