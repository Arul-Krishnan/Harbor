"""Tests for Part 3: per-hunk and per-file Do/Undo/Redo, CRLF preservation."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.chat.checkpoints import CheckpointStore, diff_line_counts, unified_diff
from harbor_backend.config import Settings


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(data_dir=tmp_path, token="test-token", provider="fake")
    return TestClient(create_app(settings))


# ── diff helpers ──────────────────────────────────────────────────────────────


def test_diff_line_counts_added_removed() -> None:
    original = "a\nb\nc\n"
    updated = "a\nb\nd\ne\n"
    added, removed = diff_line_counts(original, updated)
    assert added == 2
    assert removed == 1


def test_diff_line_counts_crlf_insensitive() -> None:
    original = "a\r\nb\r\nc\r\n"
    updated = "a\r\nb\r\nd\r\n"
    added, removed = diff_line_counts(original, updated)
    assert added == 1
    assert removed == 1


def test_unified_diff_produces_patch() -> None:
    original = "x = 1\n"
    updated = "x = 2\n"
    patch = unified_diff(original, updated, "test.py")
    assert "--- a/test.py" in patch
    assert "+++ b/test.py" in patch
    assert "-x = 1" in patch
    assert "+x = 2" in patch


# ── CheckpointStore unit tests (async, single DB connection) ──────────────────


@pytest.mark.asyncio
async def test_checkpoint_save_and_load(tmp_path: Path) -> None:
    from harbor_backend.db import Database

    db = Database(tmp_path / "harbor.db")
    await db.connect()
    store = CheckpointStore(db)
    files = [
        {
            "path": "a.py",
            "op": "modified",
            "original": "x=1\n",
            "updated": "x=2\n",
            "diff": "",
            "added": 1,
            "removed": 1,
            "status": "pending",
        }
    ]
    await store.save("turn1", str(tmp_path), files, "2024-01-01T00:00:00Z")
    doc = await store.load("turn1")
    assert doc is not None
    assert doc["turnId"] == "turn1"
    assert len(doc["files"]) == 1
    assert doc["files"][0]["path"] == "a.py"
    await db.close()


@pytest.mark.asyncio
async def test_checkpoint_update_hunk_status(tmp_path: Path) -> None:
    from harbor_backend.db import Database

    db = Database(tmp_path / "harbor.db")
    await db.connect()
    store = CheckpointStore(db)
    files = [
        {
            "path": "a.py",
            "op": "modified",
            "original": "x=1\n",
            "updated": "x=2\n",
            "diff": "",
            "added": 1,
            "removed": 1,
            "status": "pending",
        }
    ]
    await store.save("turn2", str(tmp_path), files, "2024-01-01T00:00:00Z")
    await store.update_hunk_status("turn2", "a.py", 0, "accepted", "2024-01-01T00:01:00Z")
    doc = await store.load("turn2")
    assert doc is not None
    assert doc["files"][0]["hunks"][0]["status"] == "accepted"
    await db.close()


@pytest.mark.asyncio
async def test_hunk_accept_revert_redo_unit(tmp_path: Path) -> None:
    """Per-hunk Do/Undo/Redo using CheckpointStore directly (no HTTP)."""
    from harbor_backend.db import Database

    db = Database(tmp_path / "harbor.db")
    await db.connect()
    store = CheckpointStore(db)
    files = [
        {
            "path": "d.py",
            "op": "modified",
            "original": "x=1\n",
            "updated": "x=2\n",
            "diff": unified_diff("x=1\n", "x=2\n", "d.py"),
            "added": 1,
            "removed": 1,
            "status": "pending",
        }
    ]
    await store.save("t5", str(tmp_path), files, "2024-01-01T00:00:00Z")

    # Accept hunk 0
    await store.update_hunk_status("t5", "d.py", 0, "accepted", "2024-01-01T00:01:00Z")
    doc = await store.load("t5")
    assert doc is not None
    fe = next(f for f in doc["files"] if f["path"] == "d.py")
    assert fe["hunks"][0]["status"] == "accepted"

    # Revert hunk 0
    await store.update_hunk_status("t5", "d.py", 0, "reverted", "2024-01-01T00:02:00Z")
    doc2 = await store.load("t5")
    assert doc2 is not None
    fe2 = next(f for f in doc2["files"] if f["path"] == "d.py")
    assert fe2["hunks"][0]["status"] == "reverted"

    # Redo hunk 0
    await store.update_hunk_status("t5", "d.py", 0, "accepted", "2024-01-01T00:03:00Z")
    doc3 = await store.load("t5")
    assert doc3 is not None
    fe3 = next(f for f in doc3["files"] if f["path"] == "d.py")
    assert fe3["hunks"][0]["status"] == "accepted"

    await db.close()


# ── HTTP endpoints ────────────────────────────────────────────────────────────


def _seed_checkpoint(
    tmp_path: Path, turn_id: str, file_path: str, original: str, updated: str
) -> None:
    async def _seed() -> None:
        from harbor_backend.db import Database

        db = Database(tmp_path / "data" / "harbor.db")
        await db.connect()
        store = CheckpointStore(db)
        files = [
            {
                "path": file_path,
                "op": "modified",
                "original": original,
                "updated": updated,
                "diff": unified_diff(original, updated, file_path),
                "added": 1,
                "removed": 1,
                "status": "pending",
            }
        ]
        await store.save(turn_id, str(tmp_path / "repo"), files, "2024-01-01T00:00:00Z")
        await db.close()

    asyncio.run(_seed())


def test_accept_file_writes_updated_content(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    target = repo / "a.py"
    target.write_text("x = 1\n", encoding="utf-8")

    with _client(tmp_path / "data") as client:
        _seed_checkpoint(tmp_path, "t1", "a.py", "x = 1\n", "x = 2\n")
        resp = client.post(
            "/api/v1/checkpoints/t1/files/a.py/accept",
            headers=auth_header(),
        )
        assert resp.status_code == 200
        assert target.read_text(encoding="utf-8") == "x = 2\n"


def test_revert_file_restores_original(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    target = repo / "b.py"
    target.write_text("x = 2\n", encoding="utf-8")

    with _client(tmp_path / "data") as client:
        _seed_checkpoint(tmp_path, "t2", "b.py", "x = 1\n", "x = 2\n")
        client.post("/api/v1/checkpoints/t2/files/b.py/accept", headers=auth_header())
        assert target.read_text(encoding="utf-8") == "x = 2\n"
        resp = client.post(
            "/api/v1/checkpoints/t2/files/b.py/revert",
            headers=auth_header(),
        )
        assert resp.status_code == 200
        assert target.read_text(encoding="utf-8") == "x = 1\n"


def test_redo_file_reapplies_after_revert(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    target = repo / "c.py"
    target.write_text("x = 1\n", encoding="utf-8")

    with _client(tmp_path / "data") as client:
        _seed_checkpoint(tmp_path, "t3", "c.py", "x = 1\n", "x = 2\n")
        client.post("/api/v1/checkpoints/t3/files/c.py/accept", headers=auth_header())
        client.post("/api/v1/checkpoints/t3/files/c.py/revert", headers=auth_header())
        assert target.read_text(encoding="utf-8") == "x = 1\n"
        resp = client.post(
            "/api/v1/checkpoints/t3/files/c.py/redo",
            headers=auth_header(),
        )
        assert resp.status_code == 200
        assert target.read_text(encoding="utf-8") == "x = 2\n"


def test_crlf_preserved_on_revert(tmp_path: Path) -> None:
    """Revert must restore CRLF line endings byte-exactly."""
    repo = tmp_path / "repo"
    repo.mkdir()
    target = repo / "win.py"
    original_crlf = "x = 1\r\ny = 2\r\n"
    updated_crlf = "x = 1\r\ny = 3\r\n"
    target.write_bytes(updated_crlf.encode("utf-8"))

    with _client(tmp_path / "data") as client:
        _seed_checkpoint(tmp_path, "t4", "win.py", original_crlf, updated_crlf)
        client.post("/api/v1/checkpoints/t4/files/win.py/accept", headers=auth_header())
        client.post("/api/v1/checkpoints/t4/files/win.py/revert", headers=auth_header())
        restored = target.read_bytes()
        assert restored == original_crlf.encode("utf-8"), f"Expected CRLF, got: {restored!r}"
