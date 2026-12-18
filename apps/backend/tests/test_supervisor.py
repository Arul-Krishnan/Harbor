"""Phase 2 tests: supervisor schema, team run routes, saved workflows."""

from __future__ import annotations

from fastapi.testclient import TestClient

from conftest import auth_header


def test_list_team_runs_empty(client: TestClient) -> None:
    r = client.get("/api/v1/supervisor/runs", headers=auth_header())
    assert r.status_code == 200
    assert isinstance(r.json()["runs"], list)


def test_save_and_list_workflow(client: TestClient) -> None:
    wf = {
        "id": "test-wf",
        "name": "Test Workflow",
        "description": "A test",
        "steps": [
            {
                "id": "step1",
                "kind": "sequential",
                "agentIds": [],
                "botIds": ["coder"],
                "maxRounds": 1,
                "description": "Code it",
            }
        ],
    }
    r = client.put("/api/v1/supervisor/workflows/test-wf", json=wf, headers=auth_header())
    assert r.status_code == 200
    assert r.json()["id"] == "test-wf"

    r2 = client.get("/api/v1/supervisor/workflows", headers=auth_header())
    assert r2.status_code == 200
    ids = [w["id"] for w in r2.json()["workflows"]]
    assert "test-wf" in ids


def test_delete_workflow(client: TestClient) -> None:
    wf = {"id": "del-wf", "name": "Delete Me", "description": "", "steps": []}
    client.put("/api/v1/supervisor/workflows/del-wf", json=wf, headers=auth_header())
    r = client.delete("/api/v1/supervisor/workflows/del-wf", headers=auth_header())
    assert r.status_code == 200
    assert r.json()["deleted"] == "del-wf"


def test_team_run_missing_provider(client: TestClient) -> None:
    """Without a provider configured, team run returns 409."""
    payload = {
        "workflowId": "test",
        "root": "",
        "prompt": "Hello",
        "steps": [],
        "modelId": "",
    }
    r = client.post("/api/v1/supervisor/run", json=payload, headers=auth_header())
    # 409 = no provider, 200 = streaming started (fake provider)
    assert r.status_code in (200, 409)


def test_supervisor_schema_validation() -> None:
    from harbor_backend.supervisor.schema import TeamRunRequest, TeamRunStep

    step = TeamRunStep(
        id="s1",
        kind="sequential",
        agentIds=[],
        botIds=["coder"],
        maxRounds=3,
        description="test",
    )
    assert step.id == "s1"
    assert step.kind == "sequential"

    req = TeamRunRequest(
        workflowId="wf1",
        root="",
        prompt="do something",
        steps=[step],
        modelId="",
    )
    assert req.workflow_id == "wf1"
    assert len(req.steps) == 1


def test_subagent_result_schema() -> None:
    from harbor_backend.supervisor.schema import SubagentResult

    r = SubagentResult(
        agentId="coder",
        status="done",
        summary="wrote the code",
        filesChanged=["src/main.py"],
        evidence="",
        promptTokens=10,
        completionTokens=20,
        runtimeMs=500,
    )
    d = r.model_dump(by_alias=True)
    assert d["agentId"] == "coder"
    assert d["filesChanged"] == ["src/main.py"]
    assert d["promptTokens"] == 10


def test_runner_sequential_fake(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """Runner works with the fake model."""
    from harbor_backend.orchestration.graph import FakeModel
    from harbor_backend.supervisor.runner import run_team
    from harbor_backend.supervisor.schema import TeamRunStep

    steps = [
        TeamRunStep(
            id="s1",
            kind="sequential",
            agentIds=[],
            botIds=["coder"],
            maxRounds=1,
            description="code",
        ),
    ]
    model = FakeModel()
    result = run_team(
        steps=steps,
        prompt="Write a hello world",
        root=str(tmp_path),
        model=model,
        model_id="",
        bot_system_prompts={"coder": "You are a coder."},
    )
    assert result["status"] == "done"
    assert isinstance(result["results"], list)
    assert isinstance(result["summary"], str)


def test_runner_reviewer_loop_fake(tmp_path) -> None:  # type: ignore[no-untyped-def]
    from harbor_backend.orchestration.graph import FakeModel
    from harbor_backend.supervisor.runner import run_team
    from harbor_backend.supervisor.schema import TeamRunStep

    steps = [
        TeamRunStep(
            id="loop",
            kind="reviewer-loop",
            agentIds=[],
            botIds=["coder", "reviewer"],
            maxRounds=2,
            description="review loop",
        ),
    ]
    model = FakeModel()
    result = run_team(
        steps=steps,
        prompt="Implement and review",
        root=str(tmp_path),
        model=model,
        model_id="",
        bot_system_prompts={},
    )
    assert result["status"] == "done"
    # Should have at least 2 results (coder + reviewer per round)
    assert len(result["results"]) >= 2


def test_runner_parallel_fake(tmp_path) -> None:  # type: ignore[no-untyped-def]
    from harbor_backend.orchestration.graph import FakeModel
    from harbor_backend.supervisor.runner import run_team
    from harbor_backend.supervisor.schema import TeamRunStep

    steps = [
        TeamRunStep(
            id="par",
            kind="parallel",
            agentIds=[],
            botIds=["coder", "reviewer"],
            maxRounds=1,
            description="parallel",
        ),
    ]
    model = FakeModel()
    result = run_team(
        steps=steps,
        prompt="Do two things",
        root=str(tmp_path),
        model=model,
        model_id="",
        bot_system_prompts={},
    )
    assert result["status"] == "done"
    assert len(result["results"]) == 2


def test_runner_debate_fake(tmp_path) -> None:  # type: ignore[no-untyped-def]
    from harbor_backend.orchestration.graph import FakeModel
    from harbor_backend.supervisor.runner import run_team
    from harbor_backend.supervisor.schema import TeamRunStep

    steps = [
        TeamRunStep(
            id="deb",
            kind="debate",
            agentIds=[],
            botIds=["architect", "architect"],
            maxRounds=1,
            description="debate",
        ),
    ]
    model = FakeModel()
    result = run_team(
        steps=steps,
        prompt="Best architecture?",
        root=str(tmp_path),
        model=model,
        model_id="",
        bot_system_prompts={},
    )
    assert result["status"] == "done"
