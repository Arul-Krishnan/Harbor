"""Tests for Harbor 0.5.0 additions: chat history, autocomplete, commit message, project rules."""

from pathlib import Path

from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings


def _client(data_dir: Path) -> TestClient:
    settings = Settings(data_dir=data_dir, token="test-token", provider="fake", embedder="fake")
    return TestClient(create_app(settings))


def test_chat_history_list_and_delete(tmp_path: Path) -> None:
    root = tmp_path / "repo"
    root.mkdir()
    (root / "README.md").write_text("hello\n", encoding="utf-8")
    with _client(tmp_path / "data") as client:
        # Create a chat turn
        resp = client.post(
            "/api/v1/chat",
            headers=auth_header(),
            json={"root": str(root), "mode": "ask", "prompt": "What is this?"},
        )
        assert resp.status_code == 200
        chat_id = resp.json()["id"]

        # List sessions
        list_resp = client.get("/api/v1/chat/sessions", headers=auth_header())
        assert list_resp.status_code == 200
        sessions = list_resp.json()["sessions"]
        assert any(s["id"] == chat_id for s in sessions)

        # Search sessions
        search_resp = client.get("/api/v1/chat/sessions?q=What+is", headers=auth_header())
        assert search_resp.status_code == 200
        assert any(s["id"] == chat_id for s in search_resp.json()["sessions"])

        # Delete session
        del_resp = client.delete(f"/api/v1/chat/sessions/{chat_id}", headers=auth_header())
        assert del_resp.status_code == 204

        # Confirm deleted
        after = client.get("/api/v1/chat/sessions", headers=auth_header())
        assert not any(s["id"] == chat_id for s in after.json()["sessions"])


def test_autocomplete_returns_completion(tmp_path: Path) -> None:
    with _client(tmp_path / "data") as client:
        resp = client.post(
            "/api/v1/autocomplete",
            headers=auth_header(),
            json={"prefix": "def hello():\n    ", "suffix": "\n", "language": "python"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert "completion" in body
        # fake provider returns a string; may be empty but key must exist
        assert isinstance(body["completion"], str)


def test_commit_message_returns_subject(tmp_path: Path) -> None:
    diff = (
        "diff --git a/README.md b/README.md\n"
        "--- a/README.md\n"
        "+++ b/README.md\n"
        "@@ -1 +1 @@\n"
        "-old\n"
        "+new\n"
    )
    with _client(tmp_path / "data") as client:
        resp = client.post(
            "/api/v1/git/commit-message",
            headers=auth_header(),
            json={"diff": diff},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert "subject" in body
        assert "body" in body


def test_commit_message_empty_diff(tmp_path: Path) -> None:
    with _client(tmp_path / "data") as client:
        resp = client.post(
            "/api/v1/git/commit-message",
            headers=auth_header(),
            json={"diff": ""},
        )
        assert resp.status_code == 200
        assert resp.json()["subject"] == ""


def test_plan_mode_returns_steps(tmp_path: Path) -> None:
    root = tmp_path / "repo"
    root.mkdir()
    (root / "README.md").write_text("hello\n", encoding="utf-8")
    with _client(tmp_path / "data") as client:
        resp = client.post(
            "/api/v1/chat",
            headers=auth_header(),
            json={"root": str(root), "mode": "plan", "prompt": "Add a login feature."},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["mode"] == "plan"
        assert body["wroteFiles"] is False
        assert "steps" in body
        assert isinstance(body["steps"], list)


def test_project_rules_injected(tmp_path: Path) -> None:
    """Rules from AGENTS.md and .harbor/rules/ are loaded without error."""
    root = tmp_path / "repo"
    root.mkdir()
    (root / "README.md").write_text("hello\n", encoding="utf-8")
    (root / "AGENTS.md").write_text("Always write tests.\n", encoding="utf-8")
    rules_dir = root / ".harbor" / "rules"
    rules_dir.mkdir(parents=True)
    (rules_dir / "style.md").write_text("Use 4-space indentation.\n", encoding="utf-8")

    from harbor_backend.chat.rules import load_project_rules

    rules = load_project_rules(root)
    assert "Always write tests." in rules
    assert "Use 4-space indentation." in rules

    # Chat still works with rules present
    with _client(tmp_path / "data") as client:
        resp = client.post(
            "/api/v1/chat",
            headers=auth_header(),
            json={"root": str(root), "mode": "ask", "prompt": "What is this?"},
        )
        assert resp.status_code == 200
