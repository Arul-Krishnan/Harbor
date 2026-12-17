from pathlib import Path

from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.agents.development import development_agents, development_steps
from harbor_backend.app import create_app
from harbor_backend.config import Settings
from harbor_backend.orchestration.graph import Orchestrator
from harbor_backend.providers.engines import GenerateResult


def test_development_workflow_routes_plan_design_and_patch(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path, token="test-token", provider="fake")
    with TestClient(create_app(settings)) as client:
        started = client.post(
            "/api/v1/workflows/development",
            headers=auth_header(),
            json={"context": {"folder": "notes-api"}},
        )
        assert started.status_code == 200
        body = started.json()
        assert body["status"] == "waiting-approval"
        assert "Accept the proposed patch" in body["approvalPrompt"]
        assert body["context"]["plan"].startswith("Keep the notes API")
        assert body["context"]["design"].startswith("One FastAPI")
        assert body["context"]["patch"].startswith("--- a/README.md")
        completed = body["completed"]
        assert completed.index("project-manager") < completed.index("architect")
        assert completed.index("architect") < completed.index("backend")
        assert "backend" in completed
        assert "approve" not in completed
        steps = development_steps()
        producers = [step["agentId"] for step in steps if step.get("writes") == "patch"]
        approvals = [step for step in steps if step["kind"] == "approval"]
        assert producers == ["backend"]
        assert all(step.get("agentId") != "backend" for step in approvals)


def test_producer_cannot_approve_the_patch(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path, token="test-token", provider="fake")
    with TestClient(create_app(settings)) as client:
        for record in development_agents():
            created = client.post(
                "/api/v1/agents",
                headers=auth_header(),
                json=record.model_dump(by_alias=True),
            )
            assert created.status_code == 200
            assert record.permissions["approveOwnChanges"] is False
            assert record.permissions["network"] is False
        response = client.post(
            "/api/v1/workflows/run",
            headers=auth_header(),
            json={
                "workflowId": "bad",
                "steps": [
                    {"id": "write", "kind": "agent", "agentId": "backend", "writes": "patch"},
                    {
                        "id": "approve",
                        "kind": "approval",
                        "agentId": "backend",
                        "prompt": "Ship it?",
                    },
                ],
            },
        )
        assert response.status_code == 400
        assert "approve" in response.json()["error"]["message"]


def test_missing_required_output_fails() -> None:
    agent = development_agents()[0]

    class EmptyModel:
        engine = "empty"

        def generate(self, *, system: str, prompt: str, model_id: str) -> GenerateResult:
            del system, prompt, model_id
            return GenerateResult(text="{}", prompt_tokens=1, completion_tokens=1)

    result = Orchestrator().run(
        "development",
        [{"id": "plan", "kind": "agent", "agentId": agent.id}],
        {agent.id: agent},
        EmptyModel(),
    )
    assert result["status"] == "failed"
    assert "plan" in str(result["error"])
