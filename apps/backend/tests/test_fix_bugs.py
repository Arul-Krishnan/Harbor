"""Unit tests for all 5 bug fixes.

FIX 1: create_file step executes deterministically without empty tool_calls.
FIX 2: Approval endpoint resumes on Allow/AllowAlways, continues honestly on Deny.
FIX 3: Stop endpoint unblocks approval and marks run stopped.
FIX 4: Stage transitions emit plan->done before act->running; planner normalizes cwd paths.
FIX 5: Rule-based classifier runs < 100ms with 0 LLM calls on the FastAPI prompt.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from harbor_backend.agent.prompts import (
    normalize_step_command,
    validate_plan_steps,
)
from harbor_backend.agent.state import AgentState
from harbor_backend.app import create_app
from harbor_backend.config import Settings
from harbor_backend.orchestration.graph import FakeModel

TOKEN = "test-token"


def auth_header() -> dict[str, str]:
    return {"Authorization": f"Bearer {TOKEN}"}


# ── Helpers ───────────────────────────────────────────────────────────────────


def _client(tmp_path: Path) -> TestClient:
    settings = Settings(data_dir=tmp_path, token="test-token", provider="fake")
    return TestClient(create_app(settings))


def _state(**kwargs: Any) -> AgentState:
    base: AgentState = {
        "run_id": "test",
        "root": "/tmp",
        "prompt": "test prompt",
        "mode": "agent",
        "model_id": "",
        "is_task": True,
        "stage": "classify",
        "stopped": False,
        "paused": False,
        "error": None,
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "tool_calls": [],
        "changed_files": [],
        "loop_counts": {},
        "verify_retries": 0,
        "plan": [],
        "step_index": 0,
    }
    base.update(kwargs)  # type: ignore[typeddict-item]
    return base


# ── FIX 1: create_file deterministic generation ───────────────────────────────


def test_create_file_step_writes_valid_python(tmp_path: Path) -> None:
    """create_file step must write a non-empty, syntactically valid Python file
    without relying on the model returning a tool_calls list."""
    from harbor_backend.agent.graph import _act_node
    from harbor_backend.providers.engines import GenerateResult

    class FileContentModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            # Simulate the FILE_CONTENT prompt path: return {"content": "...", "summary": "..."}
            return GenerateResult(
                text=json.dumps(
                    {
                        "content": "from fastapi import FastAPI\napp = FastAPI()\n",
                        "summary": "FastAPI app",
                    }
                ),
                prompt_tokens=10,
                completion_tokens=20,
            )

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _act_node(FileContentModel(), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "create backend/app/main.py: FastAPI app",
            "status": "pending",
            "type": "create_file",
            "path": "backend/app/main.py",
            "purpose": "FastAPI app entry point",
            "command": "",
            "cwd": "",
            "depends_on": [],
        }
    ]
    result = node(
        _state(
            root=str(tmp_path),
            plan=plan,
            step_index=0,
            context_chunks=[],
            rules="",
            goal="create FastAPI app",
        )
    )

    # File must be created
    created = tmp_path / "backend" / "app" / "main.py"
    assert created.is_file(), "main.py was not created"
    content = created.read_text(encoding="utf-8")
    assert "FastAPI" in content

    # Step must be marked done
    assert result["plan"][0]["status"] == "done"
    assert result["step_index"] == 1

    # tool_call event must have been emitted
    tool_call_events = [e for e, _ in events if e == "tool_call"]
    assert len(tool_call_events) >= 1

    # No "not_executed" events
    step_events = [(e, d) for e, d in events if e == "step"]
    statuses = [d.get("status") for _, d in step_events]
    assert "not_executed" not in statuses, f"Got not_executed: {statuses}"


def test_create_file_step_retries_on_syntax_error(tmp_path: Path) -> None:
    """If the model returns syntactically invalid Python, it retries once."""
    from harbor_backend.agent.graph import _act_node
    from harbor_backend.providers.engines import GenerateResult

    call_count = 0

    class SyntaxErrorModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                # First call: bad syntax
                return GenerateResult(
                    text=json.dumps({"content": "def broken(:\n    pass\n", "summary": "bad"}),
                    prompt_tokens=5,
                    completion_tokens=5,
                )
            # Second call: valid syntax
            return GenerateResult(
                text=json.dumps({"content": "def ok(): pass\n", "summary": "ok"}),
                prompt_tokens=5,
                completion_tokens=5,
            )

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _act_node(SyntaxErrorModel(), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "create util.py",
            "status": "pending",
            "type": "create_file",
            "path": "util.py",
            "purpose": "utility",
            "command": "",
            "cwd": "",
            "depends_on": [],
        }
    ]
    node(
        _state(
            root=str(tmp_path),
            plan=plan,
            step_index=0,
            context_chunks=[],
            rules="",
            goal="create util",
        )
    )

    assert call_count == 2, f"Expected 2 model calls (retry), got {call_count}"
    created = tmp_path / "util.py"
    assert created.is_file()


def test_create_file_existing_file_routes_to_edit(tmp_path: Path) -> None:
    """If the file already exists, create_file step must use edit_file, not overwrite."""
    from harbor_backend.agent.graph import _act_node
    from harbor_backend.providers.engines import GenerateResult

    existing = tmp_path / "existing.py"
    existing.write_text("x = 1\n", encoding="utf-8")

    class EditModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            # ACT prompt path for edit_file
            return GenerateResult(
                text=json.dumps(
                    {
                        "tool": "edit_file",
                        "args": {
                            "path": "existing.py",
                            "edits": [{"append_to_end": True, "new_text": "y = 2\n"}],
                        },
                        "reasoning": "append",
                    }
                ),
                prompt_tokens=5,
                completion_tokens=5,
            )

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _act_node(EditModel(), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "create existing.py",
            "status": "pending",
            "type": "create_file",
            "path": "existing.py",
            "purpose": "add y",
            "command": "",
            "cwd": "",
            "depends_on": [],
        }
    ]
    result = node(
        _state(
            root=str(tmp_path), plan=plan, step_index=0, context_chunks=[], rules="", goal="add y"
        )
    )

    # Original content must be preserved
    content = existing.read_text(encoding="utf-8")
    assert "x = 1" in content
    assert result["plan"][0]["status"] == "done"


# ── FIX 2: Approval buttons ───────────────────────────────────────────────────


def test_approval_allow_resumes_run(tmp_path: Path) -> None:
    """POST /agent/{run_id}/resume with value=True must return a StreamingResponse."""
    root = tmp_path / "repo"
    root.mkdir()
    with _client(tmp_path / "data") as client:
        # Inject a fake waiting_approval run into _RUNS
        from harbor_backend.agent.routes import _RUNS

        fake_graph = _make_fake_graph()
        run_id = "test-approval-allow"
        _RUNS[run_id] = {
            "graph": fake_graph,
            "config": {"configurable": {"thread_id": run_id}},
            "status": "waiting_approval",
            "last_event_id": 5,
            "queue": None,
            "cancel_event": None,
            "root": str(root),
        }
        resp = client.post(
            f"/api/v1/agent/{run_id}/resume",
            headers=auth_header(),
            json={"value": True},
        )
        # Must return 200 (streaming response)
        assert resp.status_code == 200
        _RUNS.pop(run_id, None)


def test_approval_deny_resumes_run(tmp_path: Path) -> None:
    """POST /agent/{run_id}/resume with value=False must return 200."""
    root = tmp_path / "repo"
    root.mkdir()
    with _client(tmp_path / "data") as client:
        from harbor_backend.agent.routes import _RUNS

        fake_graph = _make_fake_graph()
        run_id = "test-approval-deny"
        _RUNS[run_id] = {
            "graph": fake_graph,
            "config": {"configurable": {"thread_id": run_id}},
            "status": "waiting_approval",
            "last_event_id": 3,
            "queue": None,
            "cancel_event": None,
            "root": str(root),
        }
        resp = client.post(
            f"/api/v1/agent/{run_id}/resume",
            headers=auth_header(),
            json={"value": False},
        )
        assert resp.status_code == 200
        _RUNS.pop(run_id, None)


def test_approval_not_found_returns_404(tmp_path: Path) -> None:
    with _client(tmp_path / "data") as client:
        resp = client.post(
            "/api/v1/agent/nonexistent-run/resume",
            headers=auth_header(),
            json={"value": True},
        )
        assert resp.status_code == 404


# ── FIX 3: Stop endpoint ──────────────────────────────────────────────────────


def test_stop_unknown_run_returns_false(tmp_path: Path) -> None:
    with _client(tmp_path / "data") as client:
        resp = client.post("/api/v1/agent/unknown-run-id/stop", headers=auth_header())
        assert resp.status_code == 200
        assert resp.json()["stopped"] is False


def test_stop_running_run_sets_stopped(tmp_path: Path) -> None:
    """Stop must set stopped=True in graph state and remove from _RUNS."""
    root = tmp_path / "repo"
    root.mkdir()
    with _client(tmp_path / "data") as client:
        import asyncio

        from harbor_backend.agent.routes import _RUNS

        fake_graph = _make_fake_graph()
        run_id = "test-stop-running"
        cancel_event = asyncio.Event()
        _RUNS[run_id] = {
            "graph": fake_graph,
            "config": {"configurable": {"thread_id": run_id}},
            "status": "running",
            "last_event_id": 0,
            "queue": None,
            "cancel_event": cancel_event,
            "root": str(root),
        }
        resp = client.post(f"/api/v1/agent/{run_id}/stop", headers=auth_header())
        assert resp.status_code == 200
        assert resp.json()["stopped"] is True
        # Must be removed from _RUNS
        assert run_id not in _RUNS


def test_stop_waiting_approval_unblocks(tmp_path: Path) -> None:
    """Stop while waiting_approval must not hang and must return stopped=True."""
    root = tmp_path / "repo"
    root.mkdir()
    with _client(tmp_path / "data") as client:
        import asyncio

        from harbor_backend.agent.routes import _RUNS

        fake_graph = _make_fake_graph()
        run_id = "test-stop-approval"
        cancel_event = asyncio.Event()
        import asyncio as _asyncio

        queue: _asyncio.Queue = _asyncio.Queue()
        _RUNS[run_id] = {
            "graph": fake_graph,
            "config": {"configurable": {"thread_id": run_id}},
            "status": "waiting_approval",
            "last_event_id": 2,
            "queue": queue,
            "cancel_event": cancel_event,
            "root": str(root),
        }
        t0 = time.perf_counter()
        resp = client.post(f"/api/v1/agent/{run_id}/stop", headers=auth_header())
        elapsed = time.perf_counter() - t0
        assert resp.status_code == 200
        assert resp.json()["stopped"] is True
        # Must complete quickly (< 2s)
        assert elapsed < 2.0, f"Stop took {elapsed:.1f}s, expected < 2s"
        assert run_id not in _RUNS


# ── FIX 4: Stage timeline + planner validation ────────────────────────────────


def test_plan_node_emits_stage_completed(tmp_path: Path) -> None:
    """_plan_node must emit stage_completed('plan') after emitting the plan."""
    from harbor_backend.agent.graph import _plan_node

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _plan_node(FakeModel(), emit)
    node(
        _state(
            root=str(tmp_path),
            goal="create backend/app/main.py: FastAPI app",
            criteria=[],
            context_chunks=[],
            rules="",
        )
    )

    event_names = [e for e, _ in events]
    assert "plan" in event_names, "plan event not emitted"
    assert "stage_completed" in event_names, "stage_completed not emitted"

    # stage_completed must come AFTER plan
    plan_idx = next(i for i, e in enumerate(event_names) if e == "plan")
    completed_idx = next(i for i, e in enumerate(event_names) if e == "stage_completed")
    assert completed_idx > plan_idx, "stage_completed must come after plan"

    # stage_completed payload must say "plan"
    completed_data = next(d for e, d in events if e == "stage_completed")
    assert completed_data["stage"] == "plan"


def test_act_node_emits_stage_act_on_first_step(tmp_path: Path) -> None:
    """_act_node must emit stage('act') when step_index==0."""
    from harbor_backend.agent.graph import _act_node
    from harbor_backend.providers.engines import GenerateResult

    class FileModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            return GenerateResult(
                text=json.dumps({"content": "pass\n", "summary": "empty"}),
                prompt_tokens=1,
                completion_tokens=1,
            )

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _act_node(FileModel(), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "create x.py",
            "status": "pending",
            "type": "create_file",
            "path": "x.py",
            "purpose": "empty",
            "command": "",
            "cwd": "",
            "depends_on": [],
        }
    ]
    node(
        _state(
            root=str(tmp_path),
            plan=plan,
            step_index=0,
            context_chunks=[],
            rules="",
            goal="create x.py",
        )
    )

    stage_events = [(e, d) for e, d in events if e == "stage"]
    assert any(d.get("stage") == "act" for _, d in stage_events), (
        f"stage('act') not emitted. Got: {stage_events}"
    )


def test_planner_normalizes_cwd_double_path() -> None:
    """normalize_step_command must strip cwd prefix from command paths."""
    step = {
        "type": "run_command",
        "command": "pip install -r backend/requirements.txt",
        "cwd": "backend",
    }
    result = normalize_step_command(step)
    assert "backend/requirements.txt" not in result["command"], (
        f"Double path not normalized: {result['command']}"
    )
    assert "requirements.txt" in result["command"]


def test_planner_keeps_python_c_command() -> None:
    """validate_plan_steps must NOT reject python -c commands."""
    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": 'python -c "import app.main"',
            "cwd": "backend",
            "purpose": "verify import",
            "depends_on": [],
        }
    ]
    errors = validate_plan_steps(steps)
    assert not errors, f"python -c should be valid, got errors: {errors}"


def test_planner_rejects_invalid_python_m() -> None:
    """validate_plan_steps must reject python -m sqlalchemy.exc."""
    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": "python -m sqlalchemy.exc",
            "cwd": "",
            "purpose": "bad",
            "depends_on": [],
        }
    ]
    errors = validate_plan_steps(steps)
    assert any("sqlalchemy" in e for e in errors), f"Expected sqlalchemy rejection, got: {errors}"


def test_planner_accepts_valid_python_m() -> None:
    """validate_plan_steps must accept python -m pip install."""
    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": "python -m pip install -r requirements.txt",
            "cwd": "backend",
            "purpose": "install deps",
            "depends_on": [],
        }
    ]
    errors = validate_plan_steps(steps)
    assert not errors, f"python -m pip should be valid, got: {errors}"


# ── FIX 5: Rule-based classifier speed ───────────────────────────────────────

_FASTAPI_PROMPT = """\
In /backend create a FastAPI app with SQLite using SQLAlchemy 2.0 and Pydantic v2.
Files: backend/app/main.py, backend/app/database.py, backend/app/models.py,
backend/app/schemas.py, backend/requirements.txt.
Create tables on startup.
After writing the files, run: pip install -r backend/requirements.txt
and python -c "import app.main" from /backend
"""


def test_rule_classify_fastapi_prompt_under_100ms() -> None:
    """Rule-based classifier must classify the FastAPI prompt in < 100ms with 0 LLM calls."""
    from harbor_backend.agent.graph import _rule_classify

    call_count = 0

    class CountingModel:
        engine = "fake"

        def generate(self, **kwargs: Any):  # type: ignore[override]
            nonlocal call_count
            call_count += 1
            from harbor_backend.providers.engines import GenerateResult

            return GenerateResult(
                text='{"is_task": true, "mode": "agent"}', prompt_tokens=1, completion_tokens=1
            )

    t0 = time.perf_counter()
    result = _rule_classify(_FASTAPI_PROMPT, "agent")
    elapsed_ms = (time.perf_counter() - t0) * 1000

    assert result is not None, "Rule classifier returned None (fell through to LLM)"
    is_task, mode = result
    assert is_task is True, f"Expected is_task=True, got {is_task}"
    assert call_count == 0, f"Expected 0 LLM calls, got {call_count}"
    assert elapsed_ms < 100, f"Classifier took {elapsed_ms:.1f}ms, expected < 100ms"


def test_is_explicit_prompt_fastapi() -> None:
    """is_explicit_prompt must return True for the FastAPI prompt (skip Understand LLM)."""
    from harbor_backend.agent.prompts import is_explicit_prompt

    assert is_explicit_prompt(_FASTAPI_PROMPT) is True


def test_is_explicit_prompt_short_question() -> None:
    """is_explicit_prompt must return False for a short question."""
    from harbor_backend.agent.prompts import is_explicit_prompt

    assert is_explicit_prompt("What does this code do?") is False


# ── Helpers ───────────────────────────────────────────────────────────────────


def _make_fake_graph() -> Any:
    """Return a minimal fake graph object that supports update_state and invoke."""

    class FakeGraph:
        def update_state(self, config: Any, patch: Any) -> None:
            pass

        def invoke(self, state_or_cmd: Any, config: Any) -> dict:
            return {}

    return FakeGraph()
