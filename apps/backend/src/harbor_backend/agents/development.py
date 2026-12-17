"""Reviewed local development agents. They cannot call a cloud model or approve a patch."""

from harbor_backend.orchestration.registry import AgentRecord

_ROLES = (
    (
        "project-manager",
        "Turn the open folder into a short plan. Stay on this computer.",
        ["plan"],
    ),
    (
        "architect",
        "Write a design note for the plan. Do not approve the patch.",
        ["design"],
    ),
    (
        "senior",
        "Review the plan and design. You are not the author of the patch.",
        ["note"],
    ),
    (
        "backend",
        "Propose a unified diff for the local API. Do not approve it.",
        ["patch"],
    ),
    (
        "frontend",
        "Propose a unified diff for the local UI. Do not approve it.",
        ["note"],
    ),
    (
        "database",
        "Describe local data changes. Do not open a network connection.",
        ["note"],
    ),
    (
        "bug-fix",
        "Propose a minimal diff for a confirmed defect. Do not approve it.",
        ["note"],
    ),
    (
        "unit-test",
        "Propose a test that fails before the fix and passes after it.",
        ["note"],
    ),
    (
        "documentation",
        "Propose a short doc change that matches the patch.",
        ["note"],
    ),
)


def development_agents() -> list[AgentRecord]:
    return [_record(*item) for item in _ROLES]


def development_steps() -> list[dict[str, str]]:
    steps: list[dict[str, str]] = []
    for agent_id, _prompt, _required in _ROLES:
        step = {"id": agent_id, "kind": "agent", "agentId": agent_id}
        if agent_id == "backend":
            step["writes"] = "patch"
        steps.append(step)
    steps.append(
        {
            "id": "approve",
            "kind": "approval",
            "prompt": "Accept the proposed patch? The backend agent cannot approve it.",
        }
    )
    return steps


def _record(agent_id: str, prompt: str, required: list[str]) -> AgentRecord:
    return AgentRecord(
        id=agent_id,
        name=agent_id,
        role=agent_id,
        description=prompt,
        systemPrompt=(
            f"{prompt} Use only a local model. Reply with one JSON object "
            f"that includes {', '.join(required)}."
        ),
        modelAssignment={"mode": "catalog", "modelIds": []},
        tools=["read"],
        skills=[],
        permissions={
            "readFiles": True,
            "proposePatches": True,
            "runSandboxedCommands": False,
            "network": False,
            "approveOwnChanges": False,
        },
        timeoutMs=600_000,
        maxRetries=0,
        tokenBudget=32_000,
        outputSchema={"type": "object", "required": required},
    )
