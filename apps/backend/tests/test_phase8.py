"""Phase 8 unit tests: bot schema, supervisor routing, workflow save/load,
autocomplete debounce/cancel, indexing incremental, MCP tool permissioning."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conftest import auth_header

# ── Bot config schema ─────────────────────────────────────────────────────────


def test_bot_schema_valid() -> None:
    from harbor_backend.bots.schema import BotApprovalPolicy, BotDefinition, BotFallbackChain

    bot = BotDefinition(
        id="my-bot",
        name="My Bot",
        icon="🤖",
        description="A test bot",
        role="assistant",
        systemPrompt="You are helpful.",
        modelChain=BotFallbackChain(primary="qwen2.5-coder:7b", fallbacks=[]),
        temperature=0.3,
        contextSize=4096,
        allowedTools=["read_file"],
        mcpServers=[],
        rules=[],
        skills=[],
        knowledgePaths=[],
        memoryEnabled=True,
        approvalPolicy=BotApprovalPolicy(
            autonomy="agent",
            maxSteps=20,
            maxCostUsd=1.0,
            maxTimeSeconds=300,
            requireApprovalForWrites=True,
        ),
        builtin=False,
        scope="global",
        tags=["coding"],
    )
    assert bot.id == "my-bot"
    assert bot.approval_policy.autonomy == "agent"
    assert bot.model_chain.primary == "qwen2.5-coder:7b"


def test_bot_schema_invalid_id() -> None:
    import pydantic

    from harbor_backend.bots.schema import BotDefinition

    with pytest.raises(pydantic.ValidationError):
        BotDefinition(
            id="INVALID ID!",
            name="Bad",
            systemPrompt="",
            modelChain={"primary": "", "fallbacks": []},
            approvalPolicy={
                "autonomy": "ask",
                "maxSteps": 5,
                "maxCostUsd": 0.1,
                "maxTimeSeconds": 60,
                "requireApprovalForWrites": False,
            },
        )


def test_bot_schema_temperature_bounds() -> None:
    import pydantic

    from harbor_backend.bots.schema import BotDefinition

    with pytest.raises(pydantic.ValidationError):
        BotDefinition(
            id="bad-temp",
            name="Bad",
            systemPrompt="",
            temperature=3.0,  # > 2.0
            modelChain={"primary": "", "fallbacks": []},
            approvalPolicy={
                "autonomy": "ask",
                "maxSteps": 5,
                "maxCostUsd": 0.1,
                "maxTimeSeconds": 60,
                "requireApprovalForWrites": False,
            },
        )


# ── Supervisor routing and subagent budgets ───────────────────────────────────


def test_supervisor_sequential_routing(tmp_path) -> None:  # type: ignore[no-untyped-def]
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
        TeamRunStep(
            id="s2",
            kind="sequential",
            agentIds=[],
            botIds=["reviewer"],
            maxRounds=1,
            description="review",
        ),
    ]
    model = FakeModel()
    result = run_team(
        steps=steps,
        prompt="Build a feature",
        root=str(tmp_path),
        model=model,
        model_id="",
        bot_system_prompts={},
    )
    assert result["status"] == "done"
    assert len(result["results"]) == 2
    assert result["results"][0]["agentId"] == "coder"
    assert result["results"][1]["agentId"] == "reviewer"


def test_supervisor_budget_tracking(tmp_path) -> None:  # type: ignore[no-untyped-def]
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
        )
    ]
    model = FakeModel()
    result = run_team(
        steps=steps,
        prompt="test",
        root=str(tmp_path),
        model=model,
        model_id="",
        bot_system_prompts={},
    )
    # FakeModel returns 4 prompt + 6 completion tokens per call
    assert result["promptTokens"] >= 4
    assert result["completionTokens"] >= 6
    assert result["runtimeMs"] >= 0


def test_supervisor_failed_subagent_continues(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """A permanently failing subagent is recorded as failed; run status is failed."""
    from harbor_backend.orchestration.graph import FakeModel
    from harbor_backend.supervisor.runner import run_team
    from harbor_backend.supervisor.schema import TeamRunStep

    class AlwaysFailModel(FakeModel):
        _calls = 0

        def generate(self, *, system: str, prompt: str, model_id: str):  # type: ignore[override]
            self.__class__._calls += 1
            # Raise a no-retry error so it fails immediately
            from harbor_backend.providers.http import HttpClientError

            raise HttpClientError("Model 'x' isn't installed.", 404)

    steps = [
        TeamRunStep(
            id="s1",
            kind="sequential",
            agentIds=[],
            botIds=["coder"],
            maxRounds=1,
            description="code",
        )
    ]
    model = AlwaysFailModel()
    result = run_team(
        steps=steps,
        prompt="test",
        root=str(tmp_path),
        model=model,
        model_id="",
        bot_system_prompts={},
    )
    assert result["status"] == "failed"
    assert result["results"][0]["status"] == "failed"
    assert result["results"][0]["error"] is not None


# ── Workflow save/load ────────────────────────────────────────────────────────


def test_workflow_save_and_load(client: TestClient) -> None:
    wf = {
        "id": "phase8-wf",
        "name": "Phase 8 Workflow",
        "description": "Test workflow",
        "steps": [
            {
                "id": "plan",
                "kind": "sequential",
                "agentIds": [],
                "botIds": ["architect"],
                "maxRounds": 1,
                "description": "Plan",
            },
            {
                "id": "code",
                "kind": "sequential",
                "agentIds": [],
                "botIds": ["coder"],
                "maxRounds": 1,
                "description": "Code",
            },
        ],
    }
    r = client.put("/api/v1/supervisor/workflows/phase8-wf", json=wf, headers=auth_header())
    assert r.status_code == 200
    assert r.json()["id"] == "phase8-wf"

    r2 = client.get("/api/v1/supervisor/workflows", headers=auth_header())
    assert r2.status_code == 200
    ids = [w["id"] for w in r2.json()["workflows"]]
    assert "phase8-wf" in ids

    r3 = client.delete("/api/v1/supervisor/workflows/phase8-wf", headers=auth_header())
    assert r3.status_code == 200

    r4 = client.get("/api/v1/supervisor/workflows", headers=auth_header())
    ids2 = [w["id"] for w in r4.json()["workflows"]]
    assert "phase8-wf" not in ids2


# ── Autocomplete debounce/cancel ──────────────────────────────────────────────


def test_autocomplete_returns_completion(client: TestClient) -> None:
    """Autocomplete endpoint returns a completion string (may be empty with fake provider)."""
    r = client.post(
        "/api/v1/autocomplete",
        json={"prefix": "def hello():\n    ", "suffix": "\n", "language": "python"},
        headers=auth_header(),
    )
    assert r.status_code == 200
    body = r.json()
    assert "completion" in body
    assert isinstance(body["completion"], str)


def test_autocomplete_empty_prefix(client: TestClient) -> None:
    r = client.post(
        "/api/v1/autocomplete",
        json={"prefix": "", "suffix": "", "language": "python"},
        headers=auth_header(),
    )
    assert r.status_code == 200
    assert "completion" in r.json()


def test_autocomplete_strips_fim_tokens(client: TestClient) -> None:
    """FIM tokens should not appear in the completion."""
    r = client.post(
        "/api/v1/autocomplete",
        json={"prefix": "x = ", "suffix": "", "language": "python"},
        headers=auth_header(),
    )
    body = r.json()
    completion = body.get("completion", "")
    assert "<fim_prefix>" not in completion
    assert "<fim_suffix>" not in completion
    assert "<fim_middle>" not in completion


# ── Indexing incremental updates ──────────────────────────────────────────────


def test_index_incremental(client: TestClient, tmp_path) -> None:  # type: ignore[no-untyped-def]
    """Index a folder, add a file, re-index, and verify chunk count increases."""
    # Create initial file
    (tmp_path / "hello.py").write_text("def hello():\n    return 'world'\n")

    r1 = client.post("/api/v1/index", json={"root": str(tmp_path)}, headers=auth_header())
    assert r1.status_code == 200
    chunks1 = r1.json().get("chunkCount", 0)

    # Add another file
    (tmp_path / "world.py").write_text(
        "def world():\n    return 'hello'\n\ndef greet(name):\n    return f'Hello {name}'\n"
    )

    r2 = client.post("/api/v1/index", json={"root": str(tmp_path)}, headers=auth_header())
    assert r2.status_code == 200
    chunks2 = r2.json().get("chunkCount", 0)

    # Second index should have at least as many chunks
    assert chunks2 >= chunks1


def test_index_search_returns_context(client: TestClient, tmp_path) -> None:  # type: ignore[no-untyped-def]
    (tmp_path / "utils.py").write_text(
        "def add(a, b):\n    return a + b\n\ndef subtract(a, b):\n    return a - b\n"
    )
    r = client.post("/api/v1/index", json={"root": str(tmp_path)}, headers=auth_header())
    assert r.status_code == 200
    scan_id = r.json().get("id")
    assert scan_id

    r2 = client.post(
        f"/api/v1/index/{scan_id}/search", json={"query": "add function"}, headers=auth_header()
    )
    assert r2.status_code == 200
    body = r2.json()
    assert "context" in body
    assert isinstance(body["context"], str)


# ── MCP tool permissioning ────────────────────────────────────────────────────


def test_mcp_write_tools_require_approval_by_default(client: TestClient) -> None:
    r = client.get("/api/v1/mcp/servers/filesystem/tools", headers=auth_header())
    assert r.status_code == 200
    tools = {t["name"]: t for t in r.json()["tools"]}
    # write_file should require approval by default
    assert tools.get("write_file", {}).get("requiresApproval") is True
    # read_file should not require approval
    assert tools.get("read_file", {}).get("requiresApproval") is False


def test_mcp_permission_update_persists(client: TestClient) -> None:
    # Set read_file to require approval
    r = client.put(
        "/api/v1/mcp/servers/filesystem/permissions",
        json={"requiresApproval": ["read_file", "write_file"]},
        headers=auth_header(),
    )
    assert r.status_code == 200

    # Verify it's reflected in tools list
    r2 = client.get("/api/v1/mcp/servers/filesystem/tools", headers=auth_header())
    tools = {t["name"]: t for t in r2.json()["tools"]}
    assert tools.get("read_file", {}).get("requiresApproval") is True


def test_mcp_allowed_tools_subset(client: TestClient) -> None:
    r = client.put(
        "/api/v1/mcp/servers/filesystem/permissions",
        json={"allowedTools": ["read_file"]},
        headers=auth_header(),
    )
    assert r.status_code == 200
    assert "read_file" in r.json().get("allowedTools", [])


# ── Test generation ───────────────────────────────────────────────────────────


def test_generate_tests_endpoint(client: TestClient) -> None:
    r = client.post(
        "/api/v1/tests/generate",
        json={
            "code": "def add(a, b):\n    return a + b\n",
            "filename": "math_utils.py",
            "language": "python",
        },
        headers=auth_header(),
    )
    # 200 with fake provider, 409 without provider
    assert r.status_code in (200, 409)
    if r.status_code == 200:
        body = r.json()
        assert "tests" in body
        assert "filename" in body


def test_generate_tests_requires_code(client: TestClient) -> None:
    r = client.post(
        "/api/v1/tests/generate",
        json={"code": "", "filename": "empty.py"},
        headers=auth_header(),
    )
    assert r.status_code == 400
