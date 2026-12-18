"""SQLite access. One connection, WAL, and a lock around each statement."""

import asyncio
from datetime import UTC, datetime
from pathlib import Path

import aiosqlite

from harbor_backend.clock import parse_iso, to_iso
from harbor_backend.domain import Project


class Database:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._conn: aiosqlite.Connection | None = None
        self._lock = asyncio.Lock()

    async def connect(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = await aiosqlite.connect(self.path)
        self._conn.row_factory = aiosqlite.Row
        await self._conn.execute("PRAGMA journal_mode=WAL")
        await self._conn.execute("PRAGMA foreign_keys=ON")
        await self._migrate()

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    async def ping(self) -> bool:
        try:
            rows = await self.fetchall("SELECT 1 AS ok")
        except Exception:
            return False
        return len(rows) == 1

    async def execute(self, sql: str, params: tuple[object, ...] = ()) -> None:
        async with self._lock:
            connection = self._require()
            await connection.execute(sql, params)
            await connection.commit()

    async def fetchall(self, sql: str, params: tuple[object, ...] = ()) -> list[aiosqlite.Row]:
        async with self._lock:
            connection = self._require()
            cursor = await connection.execute(sql, params)
            return list(await cursor.fetchall())

    async def fetchone(self, sql: str, params: tuple[object, ...] = ()) -> aiosqlite.Row | None:
        rows = await self.fetchall(sql, params)
        return rows[0] if rows else None

    def _require(self) -> aiosqlite.Connection:
        if self._conn is None:
            raise RuntimeError("Database is not connected.")
        return self._conn

    async def _migrate(self) -> None:
        connection = self._require()
        await connection.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                applied_at TEXT NOT NULL
            )
            """
        )
        cursor = await connection.execute(
            "SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations"
        )
        row = await cursor.fetchone()
        current = int(row["version"]) if row is not None else 0
        if current < 1:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    root_path TEXT NOT NULL UNIQUE,
                    created_at TEXT NOT NULL,
                    last_opened_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_projects_last_opened
                ON projects (last_opened_at DESC)
                """
            )
            applied = to_iso(datetime.now(UTC))
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)",
                (applied,),
            )
            current = 1
        if current < 2:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS model_assignments (
                    scope TEXT NOT NULL,
                    role TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    quantization TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    PRIMARY KEY (scope, role)
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)",
                (to_iso(datetime.now(UTC)),),
            )
            current = 2
        if current < 3:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS agents (
                    id TEXT PRIMARY KEY,
                    document TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS workflow_tasks (
                    id TEXT PRIMARY KEY,
                    workflow_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    state_json TEXT NOT NULL,
                    prompt_tokens INTEGER NOT NULL,
                    completion_tokens INTEGER NOT NULL,
                    runtime_ms INTEGER NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?)",
                (to_iso(datetime.now(UTC)),),
            )
            current = 3
        if current < 4:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS index_scans (
                    id TEXT PRIMARY KEY,
                    root_path TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    embedder TEXT NOT NULL,
                    summary_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS index_chunks (
                    id TEXT PRIMARY KEY,
                    scan_id TEXT NOT NULL,
                    path TEXT NOT NULL,
                    start_line INTEGER NOT NULL,
                    end_line INTEGER NOT NULL,
                    symbol TEXT NOT NULL,
                    text TEXT NOT NULL,
                    embedding_json TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?)",
                (to_iso(datetime.now(UTC)),),
            )
            current = 4
        if current < 5:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS findings (
                    id TEXT PRIMARY KEY,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (5, ?)",
                (to_iso(datetime.now(UTC)),),
            )
            current = 5
        if current < 6:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS scanner_results (
                    id TEXT PRIMARY KEY,
                    root_path TEXT NOT NULL,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (6, ?)",
                (to_iso(datetime.now(UTC)),),
            )
            current = 6
        if current < 7:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS test_runs (
                    id TEXT PRIMARY KEY,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS reports (
                    id TEXT PRIMARY KEY,
                    format TEXT NOT NULL,
                    body BLOB NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (7, ?)",
                (to_iso(datetime.now(UTC)),),
            )
            current = 7
        if current < 8:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_sessions (
                    id TEXT PRIMARY KEY,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS delivery_loops (
                    id TEXT PRIMARY KEY,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (8, ?)",
                (to_iso(datetime.now(UTC)),),
            )
        if current < 9:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS context_settings (
                    model_id TEXT PRIMARY KEY,
                    num_ctx INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (9, ?)",
                (to_iso(datetime.now(UTC)),),
            )
        if current < 10:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS ai_checkpoints (
                    turn_id TEXT PRIMARY KEY,
                    root TEXT NOT NULL,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_ai_checkpoints_root ON ai_checkpoints (root)"
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (10, ?)",
                (to_iso(datetime.now(UTC)),),
            )
        if current < 11:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS project_memory (
                    id TEXT PRIMARY KEY,
                    root TEXT NOT NULL,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_project_memory_root ON project_memory (root)"
            )
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS agent_runs (
                    id TEXT PRIMARY KEY,
                    root TEXT NOT NULL,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_agent_runs_root ON agent_runs (root)"
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (11, ?)",
                (to_iso(datetime.now(UTC)),),
            )
        if current < 12:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS bots (
                    id TEXT PRIMARY KEY,
                    document TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (12, ?)",
                (to_iso(datetime.now(UTC)),),
            )
        if current < 13:
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS team_runs (
                    id TEXT PRIMARY KEY,
                    root TEXT NOT NULL,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_team_runs_root ON team_runs (root)"
            )
            await connection.execute(
                """
                CREATE TABLE IF NOT EXISTS saved_workflows (
                    id TEXT PRIMARY KEY,
                    document TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (13, ?)",
                (to_iso(datetime.now(UTC)),),
            )
        if current < 14:
            # Add root_path to chat_sessions for project-scoped history
            try:
                await connection.execute(
                    "ALTER TABLE chat_sessions ADD COLUMN root_path TEXT NOT NULL DEFAULT ''"
                )
            except Exception:
                pass  # column already exists
            await connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_chat_sessions_root ON chat_sessions (root_path)"
            )
            await connection.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (14, ?)",
                (to_iso(datetime.now(UTC)),),
            )
        await connection.commit()


def row_to_project(row: aiosqlite.Row) -> Project:
    return Project(
        id=str(row["id"]),
        name=str(row["name"]),
        root_path=str(row["root_path"]),
        created_at=parse_iso(str(row["created_at"])),
        last_opened_at=parse_iso(str(row["last_opened_at"])),
    )
