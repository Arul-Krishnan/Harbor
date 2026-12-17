"""JSON shapes shared with @harbor/contracts."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_serializer

from harbor_backend.clock import to_iso
from harbor_backend.domain import Project


class ProjectBody(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    root_path: str = Field(alias="rootPath", min_length=1, max_length=4096)


class ProjectResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    name: str
    root_path: str = Field(alias="rootPath")
    created_at: datetime = Field(alias="createdAt")
    last_opened_at: datetime = Field(alias="lastOpenedAt")
    available: bool

    @field_serializer("created_at", "last_opened_at")
    def serialize_time(self, value: datetime) -> str:
        return to_iso(value)


class ProjectListResponse(BaseModel):
    projects: list[ProjectResponse]


class HealthResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    status: Literal["ok", "degraded"]
    version: str
    service: Literal["harbor-backend"]
    phase: Literal[1]
    offline_capable: Literal[True] = Field(alias="offlineCapable")
    uptime_seconds: float = Field(alias="uptimeSeconds")
    database: Literal["ok", "error"]
    bind_host: str = Field(alias="bindHost")
    ollama: dict[str, Any] = Field(default_factory=dict)


class NetworkRequiredFeature(BaseModel):
    id: str
    description: str
    implemented: bool


class MetaResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    service: Literal["harbor-backend"]
    version: str
    phase: Literal[1]
    data_dir: str = Field(alias="dataDir")
    database: Literal["ok", "error"]
    offline_capable: Literal[True] = Field(alias="offlineCapable")
    network_required: list[NetworkRequiredFeature] = Field(alias="networkRequired")


def project_payload(project: Project, available: bool) -> dict[str, Any]:
    model = ProjectResponse.model_validate(
        {
            "id": project.id,
            "name": project.name,
            "rootPath": project.root_path,
            "createdAt": project.created_at,
            "lastOpenedAt": project.last_opened_at,
            "available": available,
        }
    )
    return model.model_dump(by_alias=True, mode="json")
