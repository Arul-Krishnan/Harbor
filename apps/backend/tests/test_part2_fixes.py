"""Tests for Part 2: project-wise chat history and per-project memory isolation."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(data_dir=tmp_path, token="test-token", provider="fake")
    return TestClient(create_app(settings))


async def _seed_sessions(db_path: Path) -> None:
    from harbor_backend.db import Database

    db = Database(db_path)
    await db.connect()
    await db.execute(
        "INSERT INTO chat_sessions (id, document, created_at, root_path) VALUES (?, ?, ?, ?)",
        ("s1", '{"mode":"ask","answer":"hello"}', "2024-01-01T00:00:00Z", "/proj/a"),
    )
    await db.execute(
        "INSERT INTO chat_sessions (id, document, created_at, root_path) VALUES (?, ?, ?, ?)",
        ("s2", '{"mode":"ask","answer":"world"}', "2024-01-02T00:00:00Z", "/proj/b"),
    )
    await db.close()


# ── DB migration: root_path column ───────────────────────────────────────────


@pytest.mark.asyncio
async def test_chat_sessions_has_root_path_column(tmp_path: Path) -> None:
    from harbor_backend.db import Database

    db = Database(tmp_path / "harbor.db")
    await db.connect()
    await db.execute(
        "INSERT INTO chat_sessions (id, document, created_at, root_path) VALUES (?, ?, ?, ?)",
        ("test-id", '{"mode":"ask"}', "2024-01-01T00:00:00Z", "/my/project"),
    )
    rows = await db.fetchall("SELECT root_path FROM chat_sessions WHERE id = 'test-id'")
    assert len(rows) == 1
    assert str(rows[0]["root_path"]) == "/my/project"
    await db.close()


# ── Chat history scoping ──────────────────────────────────────────────────────


def test_chat_history_filters_by_root(tmp_path: Path) -> None:
    with _client(tmp_path / "data") as client:
        db_path = tmp_path / "data" / "harbor.db"
        asyncio.run(_seed_sessions(db_path))

        resp = client.get(
            "/api/v1/chat/sessions",
            headers=auth_header(),
            params={"root": "/proj/a"},
        )
        assert resp.status_code == 200
        sessions = resp.json()["sessions"]
        assert len(sessions) == 1
        assert sessions[0]["id"] == "s1"

        resp2 = client.get(
            "/api/v1/chat/sessions",
            headers=auth_header(),
            params={"root": "/proj/b"},
        )
        assert resp2.status_code == 200
        sessions2 = resp2.json()["sessions"]
        assert len(sessions2) == 1
        assert sessions2[0]["id"] == "s2"

        resp3 = client.get("/api/v1/chat/sessions", headers=auth_header())
        assert resp3.status_code == 200
        assert len(resp3.json()["sessions"]) == 2


def test_chat_history_returns_root_path_field(tmp_path: Path) -> None:
    with _client(tmp_path / "data") as client:
        db_path = tmp_path / "data" / "harbor.db"

        async def seed_one() -> None:
            from harbor_backend.db import Database

            db = Database(db_path)
            await db.connect()
            await db.execute(
                "INSERT INTO chat_sessions (id, document, created_at, root_path) VALUES (?, ?, ?, ?)",
                ("s3", '{"mode":"ask"}', "2024-01-01T00:00:00Z", "/my/project"),
            )
            await db.close()

        asyncio.run(seed_one())

        resp = client.get("/api/v1/chat/sessions", headers=auth_header())
        sessions = resp.json()["sessions"]
        assert any(s.get("rootPath") == "/my/project" for s in sessions)


# ── Per-project memory isolation ─────────────────────────────────────────────


def test_memory_isolated_between_projects(tmp_path: Path) -> None:
    root_a = tmp_path / "proj_a"
    root_b = tmp_path / "proj_b"
    root_a.mkdir()
    root_b.mkdir()

    with _client(tmp_path / "data") as client:
        client.post(
            "/api/v1/agent/memory",
            headers=auth_header(),
            json={"root": str(root_a), "fact": "Use pytest for project A."},
        )
        client.post(
            "/api/v1/agent/memory",
            headers=auth_header(),
            json={"root": str(root_b), "fact": "Use jest for project B."},
        )

        resp_a = client.get(
            "/api/v1/agent/memory",
            headers=auth_header(),
            params={"root": str(root_a)},
        )
        facts_a = resp_a.json()["facts"]
        assert len(facts_a) == 1
        assert "pytest" in facts_a[0]["fact"]

        resp_b = client.get(
            "/api/v1/agent/memory",
            headers=auth_header(),
            params={"root": str(root_b)},
        )
        facts_b = resp_b.json()["facts"]
        assert len(facts_b) == 1
        assert "jest" in facts_b[0]["fact"]


def test_memory_crud_add_and_delete(tmp_path: Path) -> None:
    root = tmp_path / "proj"
    root.mkdir()

    with _client(tmp_path / "data") as client:
        add = client.post(
            "/api/v1/agent/memory",
            headers=auth_header(),
            json={"root": str(root), "fact": "Initial fact."},
        )
        assert add.status_code == 200

        listed = client.get(
            "/api/v1/agent/memory",
            headers=auth_header(),
            params={"root": str(root)},
        )
        facts = listed.json()["facts"]
        assert len(facts) == 1
        fact_id = facts[0]["id"]

        del_resp = client.delete(f"/api/v1/agent/memory/{fact_id}", headers=auth_header())
        assert del_resp.status_code == 200

        after = client.get(
            "/api/v1/agent/memory",
            headers=auth_header(),
            params={"root": str(root)},
        )
        assert after.json()["facts"] == []
