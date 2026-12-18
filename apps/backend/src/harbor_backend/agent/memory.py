"""Project memory: durable facts stored per project root in SQLite."""

from __future__ import annotations

import contextlib
import json
from typing import Any

from harbor_backend.db import Database


class MemoryStore:
    def __init__(self, database: Database) -> None:
        self._db = database

    async def load(self, root: str) -> list[dict[str, Any]]:
        rows = await self._db.fetchall(
            "SELECT document FROM project_memory WHERE root = ? ORDER BY created_at ASC",
            (root,),
        )
        result: list[dict[str, Any]] = []
        for row in rows:
            with contextlib.suppress(Exception):
                result.append(json.loads(str(row["document"])))
        return result

    async def save(self, root: str, fact: str, timestamp: str) -> None:
        import uuid

        doc = json.dumps({"fact": fact, "root": root, "createdAt": timestamp})
        await self._db.execute(
            """
            INSERT INTO project_memory (id, root, document, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (uuid.uuid4().hex, root, doc, timestamp),
        )

    async def delete(self, fact_id: str) -> None:
        await self._db.execute("DELETE FROM project_memory WHERE id = ?", (fact_id,))

    async def list_all(self, root: str) -> list[dict[str, Any]]:
        rows = await self._db.fetchall(
            "SELECT id, document, created_at FROM project_memory "
            "WHERE root = ? ORDER BY created_at DESC",
            (root,),
        )
        result: list[dict[str, Any]] = []
        for row in rows:
            try:
                doc = json.loads(str(row["document"]))
                doc["id"] = str(row["id"])
                result.append(doc)
            except Exception:
                pass
        return result
