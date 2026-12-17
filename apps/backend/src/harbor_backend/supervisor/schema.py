"""Supervisor + subagent schema."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class SubagentBudget(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    max_steps: int = Field(default=10, alias="maxSteps", ge=1, le=100)
    max_time_seconds: int = Field(default=120, alias="maxTimeSeconds", ge=1)
    max_cost_usd: float = Field(default=0.5, alias="maxCostUsd", ge=0)


class SubagentResult(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    agent_id: str = Field(alias="agentId")
    status: str  # running | done | failed | stopped
    summary: str = ""
    files_changed: list[str] = Field(default_factory=list, alias="filesChanged")
    evidence: str = ""
    prompt_tokens: int = Field(default=0, alias="promptTokens")
    completion_tokens: int = Field(default=0, alias="completionTokens")
    runtime_ms: int = Field(default=0, alias="runtimeMs")
    error: str | None = None


class TeamRunStep(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    kind: str  # sequential | parallel | reviewer-loop | debate
    agent_ids: list[str] = Field(default_factory=list, alias="agentIds")
    bot_ids: list[str] = Field(default_factory=list, alias="botIds")
    max_rounds: int = Field(default=3, alias="maxRounds")
    description: str = ""


class TeamRunRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    workflow_id: str = Field(alias="workflowId")
    root: str = ""
    prompt: str = ""
    steps: list[TeamRunStep] = Field(default_factory=list)
    model_id: str = Field(default="", alias="modelId")
    context: dict[str, Any] = Field(default_factory=dict)


class TeamRunRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    workflow_id: str = Field(alias="workflowId")
    status: str  # running | done | failed | stopped | waiting-approval
    prompt: str = ""
    root: str = ""
    steps: list[dict[str, Any]] = Field(default_factory=list)
    results: list[SubagentResult] = Field(default_factory=list)
    summary: str = ""
    prompt_tokens: int = Field(default=0, alias="promptTokens")
    completion_tokens: int = Field(default=0, alias="completionTokens")
    runtime_ms: int = Field(default=0, alias="runtimeMs")
    error: str | None = None
    created_at: str = ""
