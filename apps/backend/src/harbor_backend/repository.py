"""Recent-project persistence."""

from dataclasses import dataclass
from uuid import uuid4

from harbor_backend.clock import Clock, to_iso
from harbor_backend.db import Database, row_to_project
from harbor_backend.domain import Project
from harbor_backend.errors import ProjectNotFound


@dataclass(frozen=True)
class UpsertResult:
    project: Project
    created: bool
    removed_ids: tuple[str, ...]


class ProjectRepository:
    def __init__(self, database: Database, max_projects: int) -> None:
        self._database = database
        self._max_projects = max_projects

    async def list_projects(self) -> list[Project]:
        rows = await self._database.fetchall(
            """
            SELECT id, name, root_path, created_at, last_opened_at
            FROM projects
            ORDER BY last_opened_at DESC, rowid DESC
            """
        )
        return [row_to_project(row) for row in rows]

    async def get(self, project_id: str) -> Project | None:
        row = await self._database.fetchone(
            """
            SELECT id, name, root_path, created_at, last_opened_at
            FROM projects
            WHERE id = ?
            """,
            (project_id,),
        )
        return row_to_project(row) if row is not None else None

    async def upsert(self, root_path: str, name: str, clock: Clock) -> UpsertResult:
        existing = await self._database.fetchone(
            "SELECT id FROM projects WHERE root_path = ?",
            (root_path,),
        )
        now = to_iso(clock.now())
        created = existing is None
        if existing is None:
            project_id = str(uuid4())
            await self._database.execute(
                """
                INSERT INTO projects (id, name, root_path, created_at, last_opened_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (project_id, name, root_path, now, now),
            )
        else:
            project_id = str(existing["id"])
            await self._database.execute(
                "UPDATE projects SET name = ?, last_opened_at = ? WHERE id = ?",
                (name, now, project_id),
            )
        removed = await self._prune()
        project = await self.get(project_id)
        if project is None:
            raise RuntimeError("Project disappeared after it was saved.")
        return UpsertResult(project=project, created=created, removed_ids=tuple(removed))

    async def touch(self, project_id: str, clock: Clock) -> Project:
        now = to_iso(clock.now())
        existing = await self.get(project_id)
        if existing is None:
            raise ProjectNotFound("No project with that id.")
        await self._database.execute(
            "UPDATE projects SET last_opened_at = ? WHERE id = ?",
            (now, project_id),
        )
        updated = await self.get(project_id)
        if updated is None:
            raise ProjectNotFound("No project with that id.")
        return updated

    async def delete(self, project_id: str) -> bool:
        existing = await self.get(project_id)
        if existing is None:
            return False
        await self._database.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        return True

    async def _prune(self) -> list[str]:
        rows = await self._database.fetchall(
            """
            SELECT id FROM projects
            ORDER BY last_opened_at DESC, rowid DESC
            LIMIT -1 OFFSET ?
            """,
            (self._max_projects,),
        )
        removed = [str(row["id"]) for row in rows]
        for project_id in removed:
            await self._database.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        return removed
