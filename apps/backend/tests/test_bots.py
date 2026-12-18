"""Bot CRUD, schema validation, starter bots, duplicate, export, project scope, invalid bots."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from conftest import auth_header


def test_list_bots_returns_starters(client: TestClient) -> None:
    r = client.get("/api/v1/bots", headers=auth_header())
    assert r.status_code == 200
    body = r.json()
    assert "bots" in body
    assert "errors" in body
    ids = {b["id"] for b in body["bots"]}
    assert "coder" in ids
    assert "reviewer" in ids
    assert "test-writer" in ids
    assert "debugger" in ids
    assert "refactorer" in ids


def test_list_bots_never_null(client: TestClient) -> None:
    r = client.get("/api/v1/bots", headers=auth_header())
    assert r.status_code == 200
    body = r.json()
    assert body["bots"] is not None
    assert body["errors"] is not None


def _bot_payload(bot_id: str, name: str = "Test Bot") -> dict:
    return {
        "id": bot_id,
        "name": name,
        "icon": "🤖",
        "description": "A test bot",
        "role": "assistant",
        "systemPrompt": "You are a test bot. Project: {{project}}",
        "modelChain": {"primary": "", "fallbacks": []},
        "temperature": 0.3,
        "contextSize": 0,
        "allowedTools": ["read_file"],
        "mcpServers": [],
        "rules": [],
        "skills": [],
        "knowledgePaths": [],
        "memoryEnabled": True,
        "approvalPolicy": {
            "autonomy": "ask",
            "maxSteps": 10,
            "maxCostUsd": 0.5,
            "maxTimeSeconds": 60,
            "requireApprovalForWrites": True,
        },
        "builtin": False,
        "scope": "global",
        "tags": [],
    }


def test_upsert_and_get_bot(client: TestClient) -> None:
    r = client.put(
        "/api/v1/bots/my-test-bot", json=_bot_payload("my-test-bot"), headers=auth_header()
    )
    assert r.status_code == 200
    assert r.json()["id"] == "my-test-bot"

    r2 = client.get("/api/v1/bots/my-test-bot", headers=auth_header())
    assert r2.status_code == 200
    assert r2.json()["name"] == "Test Bot"


def test_update_bot(client: TestClient) -> None:
    client.put(
        "/api/v1/bots/update-me", json=_bot_payload("update-me", "Original"), headers=auth_header()
    )
    updated = _bot_payload("update-me", "Updated")
    r = client.put("/api/v1/bots/update-me", json=updated, headers=auth_header())
    assert r.status_code == 200
    assert r.json()["name"] == "Updated"
    r2 = client.get("/api/v1/bots/update-me", headers=auth_header())
    assert r2.json()["name"] == "Updated"


def test_delete_bot(client: TestClient) -> None:
    client.put(
        "/api/v1/bots/delete-me", json=_bot_payload("delete-me", "Delete Me"), headers=auth_header()
    )
    r = client.delete("/api/v1/bots/delete-me", headers=auth_header())
    assert r.status_code == 200
    assert r.json()["deleted"] == "delete-me"
    r2 = client.get("/api/v1/bots/delete-me", headers=auth_header())
    assert r2.status_code == 404


def test_duplicate_bot(client: TestClient) -> None:
    r = client.post(
        "/api/v1/bots/coder/duplicate",
        json={"newId": "coder-copy", "newName": "Coder (copy)"},
        headers=auth_header(),
    )
    assert r.status_code == 200
    body = r.json()
    assert body["id"] == "coder-copy"
    assert body["name"] == "Coder (copy)"
    assert body["builtin"] is False


def test_export_bot_json(client: TestClient) -> None:
    r = client.get("/api/v1/bots/coder/export?fmt=json", headers=auth_header())
    assert r.status_code == 200
    data = json.loads(r.content)
    assert data["id"] == "coder"


def test_import_bot(client: TestClient) -> None:
    bot_data = _bot_payload("imported-bot", "Imported Bot")
    r = client.post("/api/v1/bots/import", json={"bot": bot_data}, headers=auth_header())
    assert r.status_code == 200
    assert r.json()["id"] == "imported-bot"


def test_import_conflict_replace(client: TestClient) -> None:
    """Importing a bot with an existing id replaces it (upsert semantics)."""
    client.put(
        "/api/v1/bots/conflict-bot",
        json=_bot_payload("conflict-bot", "Original"),
        headers=auth_header(),
    )
    replacement = _bot_payload("conflict-bot", "Replaced")
    r = client.post("/api/v1/bots/import", json={"bot": replacement}, headers=auth_header())
    assert r.status_code == 200
    assert r.json()["name"] == "Replaced"


def test_invalid_bot_id_rejected(client: TestClient) -> None:
    payload = _bot_payload("INVALID ID!", "Bad")
    r = client.put("/api/v1/bots/INVALID-ID!", json=payload, headers=auth_header())
    assert r.status_code == 400


def test_single_char_id_accepted(client: TestClient) -> None:
    """Single-character ids must now be valid (regex fix)."""
    payload = _bot_payload("a", "A Bot")
    r = client.put("/api/v1/bots/a", json=payload, headers=auth_header())
    assert r.status_code == 200


def test_starter_bots_are_editable(client: TestClient) -> None:
    r = client.get("/api/v1/bots/reviewer", headers=auth_header())
    assert r.status_code == 200
    bot = r.json()
    bot["description"] = "Updated description"
    r2 = client.put("/api/v1/bots/reviewer", json=bot, headers=auth_header())
    assert r2.status_code == 200
    r3 = client.get("/api/v1/bots/reviewer", headers=auth_header())
    assert r3.json()["description"] == "Updated description"


def test_seeding_is_idempotent(client: TestClient) -> None:
    """Listing bots twice returns the same starter set."""
    r1 = client.get("/api/v1/bots", headers=auth_header())
    r2 = client.get("/api/v1/bots", headers=auth_header())
    ids1 = {b["id"] for b in r1.json()["bots"]}
    ids2 = {b["id"] for b in r2.json()["bots"]}
    assert ids1 == ids2


def test_project_scope_merge(client: TestClient, tmp_path: Path) -> None:
    """Project bots are merged with global bots in the list response."""
    bots_dir = tmp_path / ".harbor" / "bots"
    bots_dir.mkdir(parents=True)
    proj_bot = _bot_payload("proj-bot", "Project Bot")
    proj_bot["scope"] = "project"
    (bots_dir / "proj-bot.yaml").write_text(json.dumps(proj_bot), encoding="utf-8")
    r = client.get(f"/api/v1/bots?root={tmp_path}", headers=auth_header())
    assert r.status_code == 200
    ids = {b["id"] for b in r.json()["bots"]}
    assert "proj-bot" in ids
    assert "coder" in ids  # global starters still present


def test_project_bot_yaml_written(client: TestClient, tmp_path: Path) -> None:
    """PUT with scope=project writes a YAML file under .harbor/bots/."""
    payload = _bot_payload("yaml-bot", "YAML Bot")
    payload["scope"] = "project"
    payload["root"] = str(tmp_path)
    r = client.put("/api/v1/bots/yaml-bot", json=payload, headers=auth_header())
    assert r.status_code == 200
    yaml_path = tmp_path / ".harbor" / "bots" / "yaml-bot.yaml"
    assert yaml_path.exists()


def test_invalid_yaml_listed_not_dropped(client: TestClient, tmp_path: Path) -> None:
    """A corrupt YAML file appears in errors[], not silently dropped."""
    bots_dir = tmp_path / ".harbor" / "bots"
    bots_dir.mkdir(parents=True)
    (bots_dir / "broken.yaml").write_text("{{{{not valid yaml: [", encoding="utf-8")
    r = client.get(f"/api/v1/bots?root={tmp_path}", headers=auth_header())
    assert r.status_code == 200
    body = r.json()
    assert len(body["errors"]) >= 1
    assert any("broken" in e["source"] or e.get("invalid") for e in body["errors"])


def test_atomic_write(tmp_path: Path) -> None:
    """_write_yaml_bot_atomic leaves no temp file on success."""
    from harbor_backend.bots.schema import BotDefinition, BotFallbackChain
    from harbor_backend.bots.store import _write_yaml_bot_atomic

    bot = BotDefinition(
        id="atomic-test",
        name="Atomic",
        systemPrompt="",
        modelChain=BotFallbackChain(),
    )
    dest = tmp_path / "atomic-test.yaml"
    _write_yaml_bot_atomic(dest, bot)
    assert dest.exists()
    # No leftover .tmp files
    assert not list(tmp_path.glob("*.tmp"))


def test_bot_test_panel_fake_provider(client: TestClient) -> None:
    r = client.post(
        "/api/v1/bots/coder/test",
        json={"prompt": "Hello, what can you do?"},
        headers=auth_header(),
    )
    assert r.status_code in (200, 409)
    if r.status_code == 200:
        body = r.json()
        assert "promptTokens" in body
        assert "costUsd" in body


def test_all_starter_bots_have_required_fields(client: TestClient) -> None:
    r = client.get("/api/v1/bots", headers=auth_header())
    for bot in r.json()["bots"]:
        assert bot["id"]
        assert bot["name"]
        assert bot["icon"]
        assert "systemPrompt" in bot
        assert "approvalPolicy" in bot
        assert bot["approvalPolicy"]["autonomy"] in ("ask", "agent", "plan-only")
