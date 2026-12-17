"""Agent registry. Permissions cannot grant network or self-approval."""

import json
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from harbor_backend.db import Database


class PermissionError(ValueError):
    pass


class AgentRecord(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{1,64}$")
    name: str
    role: str
    description: str
    system_prompt: str = Field(alias="systemPrompt")
    model_assignment: dict[str, Any] = Field(alias="modelAssignment")
    tools: list[str] = []
    skills: list[str] = []
    permissions: dict[str, bool]
    timeout_ms: int = Field(alias="timeoutMs", ge=1)
    max_retries: int = Field(alias="maxRetries", ge=0, le=5)
    token_budget: int = Field(alias="tokenBudget", ge=1)
    output_schema: dict[str, Any] | None = Field(default=None, alias="outputSchema")

    model_config = ConfigDict(populate_by_name=True)

    @field_validator("permissions")
    @classmethod
    def reject_forbidden(cls, value: dict[str, bool]) -> dict[str, bool]:
        if value.get("network") or value.get("approveOwnChanges"):
            raise PermissionError("Agents cannot receive network or approveOwnChanges.")
        return value


class AgentRegistry:
    def __init__(self, database: Database) -> None:
        self._database = database

    async def list_agents(self) -> list[AgentRecord]:
        rows = await self._database.fetchall("SELECT document FROM agents ORDER BY id")
        return [AgentRecord.model_validate_json(str(row["document"])) for row in rows]

    async def get(self, agent_id: str) -> AgentRecord | None:
        row = await self._database.fetchone("SELECT document FROM agents WHERE id = ?", (agent_id,))
        if row is None:
            return None
        return AgentRecord.model_validate_json(str(row["document"]))

    async def upsert(self, record: AgentRecord) -> None:
        document = json.dumps(record.model_dump(by_alias=True))
        await self._database.execute(
            """
            INSERT INTO agents (id, document) VALUES (?, ?)
            ON CONFLICT(id) DO UPDATE SET document = excluded.document
            """,
            (record.id, document),
        )

    async def remove(self, agent_id: str) -> None:
        await self._database.execute("DELETE FROM agents WHERE id = ?", (agent_id,))
