"""Bot definition schema. Bots are custom agents with a fixed personality."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class BotFallbackChain(BaseModel):
    """Ordered list of model IDs to try (local → free → paid)."""

    model_config = ConfigDict(populate_by_name=True)

    primary: str = ""
    fallbacks: list[str] = Field(default_factory=list)


class BotApprovalPolicy(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    autonomy: str = "ask"          # ask | agent | plan-only
    max_steps: int = Field(default=20, alias="maxSteps", ge=1, le=200)
    max_cost_usd: float = Field(default=1.0, alias="maxCostUsd", ge=0)
    max_time_seconds: int = Field(default=300, alias="maxTimeSeconds", ge=1)
    require_approval_for_writes: bool = Field(default=True, alias="requireApprovalForWrites")


class BotDefinition(BaseModel):
    """Full bot definition — stored as JSON in SQLite and as YAML in .harbor/bots/."""

    model_config = ConfigDict(populate_by_name=True)

    id: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")
    name: str
    icon: str = "🤖"
    description: str = ""
    role: str = "assistant"

    # Prompt
    system_prompt: str = Field(default="", alias="systemPrompt")

    # Model
    model_chain: BotFallbackChain = Field(default_factory=BotFallbackChain, alias="modelChain")
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    context_size: int = Field(default=0, alias="contextSize", ge=0)

    # Capabilities
    allowed_tools: list[str] = Field(default_factory=list, alias="allowedTools")
    mcp_servers: list[str] = Field(default_factory=list, alias="mcpServers")
    rules: list[str] = Field(default_factory=list)
    skills: list[str] = Field(default_factory=list)
    knowledge_paths: list[str] = Field(default_factory=list, alias="knowledgePaths")

    # Behaviour
    memory_enabled: bool = Field(default=True, alias="memoryEnabled")
    approval_policy: BotApprovalPolicy = Field(
        default_factory=BotApprovalPolicy, alias="approvalPolicy"
    )

    # Metadata
    builtin: bool = False
    scope: str = "global"          # global | project
    tags: list[str] = Field(default_factory=list)
    extra: dict[str, Any] = Field(default_factory=dict)
