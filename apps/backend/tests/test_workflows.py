import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.app import create_app
from harbor_backend.config import Settings
from harbor_backend.orchestration.graph import Orchestrator, WorkflowError
from harbor_backend.orchestration.registry import AgentRecord
from harbor_backend.orchestration.routes import drop_task_memory
from harbor_backend.providers.engines import GenerateResult


def test_registry_rejects_network_and_self_approval(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        _reject_network(client)
        payload = _agent("planner")
        payload["permissions"]["approveOwnChanges"] = True
        response = client.post("/api/v1/agents", headers=auth_header(), json=payload)
        assert response.status_code == 400
        assert "approveOwnChanges" in response.json()["error"]["message"]


def _reject_network(client: TestClient) -> None:
    payload = _agent("planner")
    payload["permissions"]["network"] = True
    response = client.post("/api/v1/agents", headers=auth_header(), json=payload)
    assert response.status_code == 400
    assert "network" in response.json()["error"]["message"]


def test_workflow_waits_for_approval_and_survives_a_restart(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        _run_until_restart(client)


def _run_until_restart(client: TestClient) -> None:
    for agent_id, retries in (("planner", 0), ("writer", 0), ("writer-slow", 1)):
        body = _agent(agent_id, retries)
        created = client.post("/api/v1/agents", headers=auth_header(), json=body)
        assert created.status_code == 200
    steps = [
        {"id": "plan", "kind": "agent", "agentId": "planner"},
        {"id": "pair", "kind": "parallel", "agentIds": ["writer", "writer-slow"]},
        {
            "id": "choose",
            "kind": "condition",
            "whenKey": "continue",
            "then": "approve",
            "else": "end",
        },
        {"id": "approve", "kind": "approval", "prompt": "Accept the notes plan?"},
    ]
    started = client.post(
        "/api/v1/workflows/run",
        headers=auth_header(),
        json={"workflowId": "notes", "steps": steps, "context": {"folder": "notes-api"}},
    )
    assert started.status_code == 200
    body = started.json()
    assert body["status"] == "waiting-approval"
    assert body["approvalPrompt"] == "Accept the notes plan?"
    assert body["promptTokens"] > 0
    assert body["completionTokens"] > 0
    drop_task_memory(body["id"])
    reloaded = client.get(f"/api/v1/workflows/{body['id']}", headers=auth_header())
    assert reloaded.status_code == 200
    assert reloaded.json()["status"] == "waiting-approval"
    resumed = client.post(
        f"/api/v1/workflows/{body['id']}/resume",
        headers=auth_header(),
        json={"approved": True},
    )
    assert resumed.status_code == 200
    assert resumed.json()["status"] == "succeeded"
    assert resumed.json()["promptTokens"] == body["promptTokens"]
    listed = client.get("/api/v1/agents", headers=auth_header())
    assert {item["id"] for item in listed.json()["agents"]} == {"planner", "writer", "writer-slow"}


def test_delegate_shares_context_and_rejection_stops_the_next_agent(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        for agent_id in ("planner", "writer", "closer"):
            created = client.post("/api/v1/agents", headers=auth_header(), json=_agent(agent_id))
            assert created.status_code == 200
        steps = [
            {"id": "plan", "kind": "agent", "agentId": "planner"},
            {"id": "hand", "kind": "delegate", "agentId": "writer"},
            {"id": "approve", "kind": "approval", "prompt": "Ship the note?"},
            {"id": "close", "kind": "agent", "agentId": "closer"},
        ]
        started = client.post(
            "/api/v1/workflows/run",
            headers=auth_header(),
            json={"workflowId": "notes", "steps": steps, "context": {"folder": "notes-api"}},
        )
        body = started.json()
        assert body["status"] == "waiting-approval"
        assert body["context"]["delegatedTo"] == "writer"
        assert body["context"]["continue"] is True
        rejected = client.post(
            f"/api/v1/workflows/{body['id']}/resume",
            headers=auth_header(),
            json={"approved": False},
        )
        assert rejected.status_code == 200
        assert rejected.json()["status"] == "cancelled"
        assert "closer" not in rejected.json()["completed"]
        assert rejected.json()["promptTokens"] == body["promptTokens"]


def test_crash_recovery_continues_the_saved_graph(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        for agent_id in ("planner", "closer"):
            created = client.post("/api/v1/agents", headers=auth_header(), json=_agent(agent_id))
            assert created.status_code == 200
        steps = [
            {"id": "plan", "kind": "agent", "agentId": "planner"},
            {"id": "approve", "kind": "approval", "prompt": "Continue?"},
            {"id": "close", "kind": "agent", "agentId": "closer"},
        ]
        started = client.post(
            "/api/v1/workflows/run",
            headers=auth_header(),
            json={"workflowId": "notes", "steps": steps},
        )
        body = started.json()
        assert body["status"] == "waiting-approval"
        drop_task_memory(body["id"])
        resumed = client.post(
            f"/api/v1/workflows/{body['id']}/resume",
            headers=auth_header(),
            json={"approved": True},
        )
        assert resumed.status_code == 200
        finished = resumed.json()
        assert finished["status"] == "succeeded"
        assert "closer" in finished["completed"]
        assert finished["promptTokens"] > body["promptTokens"]


def test_token_budget_stops_the_workflow(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        agent = _agent("planner")
        agent["tokenBudget"] = 1
        assert client.post("/api/v1/agents", headers=auth_header(), json=agent).status_code == 200
        started = client.post(
            "/api/v1/workflows/run",
            headers=auth_header(),
            json={
                "workflowId": "notes",
                "steps": [{"id": "plan", "kind": "agent", "agentId": "planner"}],
            },
        )
        assert started.status_code == 200
        assert started.json()["status"] == "failed"
        assert "token budget" in started.json()["error"]


def test_timeout_is_retried_then_reported(tmp_path: Path) -> None:
    del tmp_path

    class SlowModel:
        engine = "slow"

        def generate(self, *, system: str, prompt: str, model_id: str) -> GenerateResult:
            del system, prompt, model_id
            time.sleep(0.02)
            return GenerateResult(text="{}", prompt_tokens=1, completion_tokens=1)

    agent = AgentRecord.model_validate(_agent("planner"))
    agent.timeout_ms = 1
    agent.max_retries = 1
    with pytest.raises(WorkflowError, match="exceeded"):
        Orchestrator().run(
            "notes",
            [{"id": "plan", "kind": "agent", "agentId": "planner"}],
            {"planner": agent},
            SlowModel(),
        )


def test_missing_provider_is_refused(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path, token="test-token", provider="none")
    with TestClient(create_app(settings)) as client:
        response = client.post(
            "/api/v1/workflows/run",
            headers=auth_header(),
            json={"workflowId": "notes", "steps": []},
        )
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "no_provider"


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(data_dir=tmp_path, token="test-token", provider="fake")
    return TestClient(create_app(settings))


def _agent(agent_id: str, retries: int = 0) -> dict[str, Any]:
    return {
        "id": agent_id,
        "name": agent_id,
        "role": agent_id,
        "description": "Reviews the sample without a cloud model.",
        "systemPrompt": "Stay on this computer.",
        "modelAssignment": {"mode": "catalog", "modelIds": []},
        "tools": ["read"],
        "skills": [],
        "permissions": {
            "readFiles": True,
            "proposePatches": True,
            "runSandboxedCommands": False,
            "network": False,
            "approveOwnChanges": False,
        },
        "timeoutMs": 5000,
        "maxRetries": retries,
        "tokenBudget": 1000,
        "outputSchema": {"type": "object"},
    }
