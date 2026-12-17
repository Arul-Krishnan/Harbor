"""Open, list, and forget project folders."""

from pathlib import Path
from typing import Any

from harbor_backend.broker import EventBroker
from harbor_backend.clock import Clock
from harbor_backend.domain import Project
from harbor_backend.errors import ProjectNotFound
from harbor_backend.filesystem import DirectoryResolver, display_name
from harbor_backend.repository import ProjectRepository, UpsertResult
from harbor_backend.schemas import project_payload


class ProjectService:
    def __init__(
        self,
        repository: ProjectRepository,
        resolver: DirectoryResolver,
        broker: EventBroker,
        clock: Clock,
    ) -> None:
        self._repository = repository
        self._resolver = resolver
        self._broker = broker
        self._clock = clock

    async def list_projects(self) -> list[dict[str, Any]]:
        projects = await self._repository.list_projects()
        return [project_payload(project, self._available(project)) for project in projects]

    async def get_project(self, project_id: str) -> dict[str, Any]:
        project = await self._require(project_id)
        return project_payload(project, self._available(project))

    async def open_project(self, root_path: str) -> tuple[dict[str, Any], bool]:
        resolved = self._resolver.resolve_directory(root_path)
        result = await self._repository.upsert(str(resolved), display_name(resolved), self._clock)
        await self._publish_upsert(result)
        for removed_id in result.removed_ids:
            await self._broker.publish({"type": "project.removed", "payload": {"id": removed_id}})
        return project_payload(result.project, True), result.created

    async def touch_project(self, project_id: str) -> dict[str, Any]:
        project = await self._repository.touch(project_id, self._clock)
        payload = project_payload(project, self._available(project))
        await self._broker.publish({"type": "project.upserted", "payload": payload})
        return payload

    async def remove_project(self, project_id: str) -> None:
        deleted = await self._repository.delete(project_id)
        if not deleted:
            raise ProjectNotFound("No project with that id.")
        await self._broker.publish({"type": "project.removed", "payload": {"id": project_id}})

    async def _require(self, project_id: str) -> Project:
        project = await self._repository.get(project_id)
        if project is None:
            raise ProjectNotFound("No project with that id.")
        return project

    def _available(self, project: Project) -> bool:
        return Path(project.root_path).is_dir()

    async def _publish_upsert(self, result: UpsertResult) -> None:
        payload = project_payload(result.project, True)
        await self._broker.publish({"type": "project.upserted", "payload": payload})
