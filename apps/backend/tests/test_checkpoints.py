"""Tests for AI checkpoint state machine: pending, accepted, reverted, re-applied,
checkpoint save/restore for edit/create/delete/rename, and diff line counting."""

from __future__ import annotations

from pathlib import Path

import pytest

from harbor_backend.chat.checkpoints import (
    CheckpointStore,
    build_file_entry,
    diff_line_counts,
    remove_file,
    restore_file,
    unified_diff,
)

# ── Diff line counting ────────────────────────────────────────────────────────


def test_diff_line_counts_basic() -> None:
    original = "line1\nline2\nline3\n"
    updated = "line1\nline2 modified\nline3\nline4\n"
    added, removed = diff_line_counts(original, updated)
    assert added >= 1
    assert removed >= 1


def test_diff_line_counts_crlf_ignored() -> None:
    """CRLF vs LF differences should not count as changes."""
    original = "line1\r\nline2\r\nline3\r\n"
    updated = "line1\nline2\nline3\n"
    added, removed = diff_line_counts(original, updated)
    assert added == 0
    assert removed == 0


def test_diff_line_counts_pure_addition() -> None:
    original = "a\nb\n"
    updated = "a\nb\nc\nd\n"
    added, removed = diff_line_counts(original, updated)
    assert added == 2
    assert removed == 0


def test_diff_line_counts_pure_deletion() -> None:
    original = "a\nb\nc\n"
    updated = "a\n"
    added, removed = diff_line_counts(original, updated)
    assert added == 0
    assert removed == 2


def test_diff_line_counts_empty_to_content() -> None:
    added, removed = diff_line_counts("", "hello\nworld\n")
    assert added == 2
    assert removed == 0


def test_unified_diff_contains_path() -> None:
    diff = unified_diff("old\n", "new\n", "src/app.py")
    assert "src/app.py" in diff
    assert "-old" in diff
    assert "+new" in diff


# ── File operations ───────────────────────────────────────────────────────────


def test_restore_file_writes_original(tmp_path: Path) -> None:
    target = tmp_path / "app.py"
    target.write_text("updated content", encoding="utf-8")
    restore_file(tmp_path, "app.py", "original content")
    assert target.read_text(encoding="utf-8") == "original content"


def test_restore_file_recreates_deleted(tmp_path: Path) -> None:
    restore_file(tmp_path, "new.py", "created content")
    assert (tmp_path / "new.py").read_text(encoding="utf-8") == "created content"


def test_remove_file_deletes(tmp_path: Path) -> None:
    target = tmp_path / "to_delete.py"
    target.write_text("bye", encoding="utf-8")
    remove_file(tmp_path, "to_delete.py")
    assert not target.exists()


def test_remove_file_noop_if_missing(tmp_path: Path) -> None:
    # Should not raise
    remove_file(tmp_path, "nonexistent.py")


def test_build_file_entry_captures_original(tmp_path: Path) -> None:
    f = tmp_path / "app.py"
    f.write_text("original\n", encoding="utf-8")
    entry = build_file_entry(tmp_path, "app.py", "updated\n", op="modified")
    assert entry["original"] == "original\n"
    assert entry["updated"] == "updated\n"
    assert entry["op"] == "modified"
    assert entry["status"] == "pending"
    assert entry["added"] >= 0
    assert entry["removed"] >= 0


def test_build_file_entry_new_file(tmp_path: Path) -> None:
    entry = build_file_entry(tmp_path, "new.py", "content\n", op="created")
    assert entry["original"] == ""
    assert entry["added"] >= 1


# ── CheckpointStore state machine ────────────────────────────────────────────


class FakeDB:
    """Minimal in-memory DB for testing CheckpointStore."""

    def __init__(self) -> None:
        self._rows: dict[str, str] = {}

    async def execute(self, sql: str, params: tuple[object, ...] = ()) -> None:
        sql_upper = sql.strip().upper()
        if "INSERT INTO AI_CHECKPOINTS" in sql_upper:
            # INSERT INTO ai_checkpoints (turn_id, root, document, created_at) VALUES (?, ?, ?, ?)
            # ON CONFLICT ... DO UPDATE SET document = excluded.document
            turn_id = str(params[0])
            doc = str(params[2])
            self._rows[turn_id] = doc
        elif "UPDATE AI_CHECKPOINTS SET DOCUMENT" in sql_upper:
            # UPDATE ai_checkpoints SET document = ? WHERE turn_id = ?
            doc = str(params[0])
            turn_id = str(params[1])
            self._rows[turn_id] = doc

    async def fetchone(self, sql: str, params: tuple[object, ...] = ()) -> dict[str, str] | None:
        turn_id = str(params[0])
        doc = self._rows.get(turn_id)
        if doc is None:
            return None
        return {"document": doc}

    async def fetchall(self, sql: str, params: tuple[object, ...] = ()) -> list[dict[str, str]]:
        root = str(params[0]) if params else ""
        return [{"document": v} for v in self._rows.values() if root in v]


@pytest.fixture()
def store() -> CheckpointStore:
    return CheckpointStore(FakeDB())


@pytest.mark.asyncio
async def test_checkpoint_save_and_load(store: CheckpointStore) -> None:
    files = [
        {"path": "a.py", "op": "modified", "original": "old", "updated": "new", "status": "pending"}
    ]
    await store.save("turn1", "/project", files, "2024-01-01T00:00:00Z")
    doc = await store.load("turn1")
    assert doc is not None
    assert doc["turnId"] == "turn1"
    assert doc["files"][0]["path"] == "a.py"
    assert doc["files"][0]["status"] == "pending"


@pytest.mark.asyncio
async def test_checkpoint_update_file_status_pending_to_accepted(store: CheckpointStore) -> None:
    files = [
        {"path": "a.py", "op": "modified", "original": "old", "updated": "new", "status": "pending"}
    ]
    await store.save("turn2", "/project", files, "2024-01-01T00:00:00Z")
    await store.update_file_status("turn2", "a.py", "accepted", "2024-01-01T00:01:00Z")
    doc = await store.load("turn2")
    assert doc is not None
    assert doc["files"][0]["status"] == "accepted"


@pytest.mark.asyncio
async def test_checkpoint_update_file_status_accepted_to_reverted(store: CheckpointStore) -> None:
    files = [
        {
            "path": "b.py",
            "op": "modified",
            "original": "old",
            "updated": "new",
            "status": "accepted",
        }
    ]
    await store.save("turn3", "/project", files, "2024-01-01T00:00:00Z")
    await store.update_file_status("turn3", "b.py", "reverted", "2024-01-01T00:02:00Z")
    doc = await store.load("turn3")
    assert doc is not None
    assert doc["files"][0]["status"] == "reverted"


@pytest.mark.asyncio
async def test_checkpoint_update_file_status_reverted_to_accepted(store: CheckpointStore) -> None:
    files = [
        {
            "path": "c.py",
            "op": "modified",
            "original": "old",
            "updated": "new",
            "status": "reverted",
        }
    ]
    await store.save("turn4", "/project", files, "2024-01-01T00:00:00Z")
    await store.update_file_status("turn4", "c.py", "accepted", "2024-01-01T00:03:00Z")
    doc = await store.load("turn4")
    assert doc is not None
    assert doc["files"][0]["status"] == "accepted"


@pytest.mark.asyncio
async def test_checkpoint_hunk_status_update(store: CheckpointStore) -> None:
    files = [
        {"path": "d.py", "op": "modified", "original": "old", "updated": "new", "status": "pending"}
    ]
    await store.save("turn5", "/project", files, "2024-01-01T00:00:00Z")
    await store.update_hunk_status("turn5", "d.py", 0, "accepted", "2024-01-01T00:04:00Z")
    doc = await store.load("turn5")
    assert doc is not None
    assert doc["files"][0]["hunks"][0]["status"] == "accepted"


@pytest.mark.asyncio
async def test_checkpoint_load_missing_returns_none(store: CheckpointStore) -> None:
    result = await store.load("nonexistent")
    assert result is None


# ── Full accept/revert/reapply via HTTP routes ────────────────────────────────


def test_checkpoint_accept_revert_reapply_via_routes(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from harbor_backend.app import create_app
    from harbor_backend.config import Settings

    TOKEN = "test-token"
    headers = {"Authorization": f"Bearer {TOKEN}"}
    root = tmp_path / "repo"
    root.mkdir()
    target = root / "app.py"
    target.write_text("original content\n", encoding="utf-8")

    settings = Settings(data_dir=tmp_path / "data", token=TOKEN, provider="fake")
    with TestClient(create_app(settings)) as client:
        # Save a checkpoint manually via the chat route (edit mode)
        resp = client.post(
            "/api/v1/chat",
            headers=headers,
            json={"root": str(root), "mode": "edit", "prompt": "Update app.py"},
        )
        assert resp.status_code == 200
        body = resp.json()
        turn_id = body.get("turnId") or body.get("id")
        assert turn_id

        # Accept the turn
        accept_resp = client.post(f"/api/v1/checkpoints/{turn_id}/accept", headers=headers)
        assert accept_resp.status_code == 200
        doc = accept_resp.json()
        # All files should be accepted or there are no pending files
        for f in doc.get("files", []):
            assert f["status"] in ("accepted", "pending")

        # Revert the turn
        revert_resp = client.post(f"/api/v1/checkpoints/{turn_id}/revert", headers=headers)
        assert revert_resp.status_code == 200
        doc2 = revert_resp.json()
        for f in doc2.get("files", []):
            assert f["status"] == "reverted"

        # Re-apply the turn
        reapply_resp = client.post(f"/api/v1/checkpoints/{turn_id}/reapply", headers=headers)
        assert reapply_resp.status_code == 200
        doc3 = reapply_resp.json()
        for f in doc3.get("files", []):
            assert f["status"] == "accepted"


def test_checkpoint_per_file_accept_revert(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from harbor_backend.app import create_app
    from harbor_backend.config import Settings

    TOKEN = "test-token"
    headers = {"Authorization": f"Bearer {TOKEN}"}
    root = tmp_path / "repo"
    root.mkdir()
    (root / "app.py").write_text("original\n", encoding="utf-8")

    settings = Settings(data_dir=tmp_path / "data", token=TOKEN, provider="fake")
    with TestClient(create_app(settings)) as client:
        resp = client.post(
            "/api/v1/chat",
            headers=headers,
            json={"root": str(root), "mode": "edit", "prompt": "Update app.py"},
        )
        assert resp.status_code == 200
        turn_id = resp.json().get("turnId") or resp.json().get("id")

        # Per-file accept
        acc = client.post(f"/api/v1/checkpoints/{turn_id}/files/app.py/accept", headers=headers)
        assert acc.status_code == 200

        # Per-file revert
        rev = client.post(f"/api/v1/checkpoints/{turn_id}/files/app.py/revert", headers=headers)
        assert rev.status_code == 200


def test_checkpoint_not_found_returns_404(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from harbor_backend.app import create_app
    from harbor_backend.config import Settings

    TOKEN = "test-token"
    headers = {"Authorization": f"Bearer {TOKEN}"}
    settings = Settings(data_dir=tmp_path / "data", token=TOKEN, provider="fake")
    with TestClient(create_app(settings)) as client:
        resp = client.get("/api/v1/checkpoints/nonexistent-turn", headers=headers)
        assert resp.status_code == 404
