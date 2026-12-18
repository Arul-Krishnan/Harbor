"""Tests for the agent graph, tools, memory, and routes."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from tests.conftest import auth_header

from harbor_backend.agent.graph import (
    after_act,
    after_clarify,
    after_classify,
    after_plan,
    after_verify,
)
from harbor_backend.agent.memory import MemoryStore
from harbor_backend.agent.state import AgentState
from harbor_backend.agent.tools import (
    ToolError,
    check_loop,
    dispatch,
    edit_file,
    needs_approval,
    read_file,
    repo_map,
    search_files,
)
from harbor_backend.app import create_app
from harbor_backend.config import Settings
from harbor_backend.orchestration.graph import FakeModel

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


# ── Graph routing ─────────────────────────────────────────────────────────────


def test_classify_quick_answer_skips_to_report() -> None:
    state = _state(is_task=False, mode="ask")
    assert after_classify(state) == "understand"  # understand always runs
    # After clarify with is_task=False → report
    assert after_clarify(state) == "report"


def test_classify_task_goes_to_understand() -> None:
    state = _state(is_task=True, mode="agent")
    assert after_classify(state) == "understand"


def test_plan_only_mode_stops_after_plan() -> None:
    plan = [{"id": "1", "text": "step", "status": "pending"}]
    state = _state(is_task=True, mode="plan", plan=plan)
    assert after_plan(state) == "report"


def test_agent_mode_continues_to_act() -> None:
    plan = [{"id": "1", "text": "step", "status": "pending"}]
    state = _state(is_task=True, mode="agent", plan=plan)
    assert after_plan(state) == "act"


def test_stopped_flag_routes_to_report() -> None:
    state = _state(stopped=True, mode="agent")
    assert after_classify(state) == "report"
    assert after_plan(state) == "report"


def test_act_advances_when_steps_remain() -> None:
    plan = [
        {"id": "1", "text": "a", "status": "done"},
        {"id": "2", "text": "b", "status": "pending"},
    ]
    state = _state(plan=plan, step_index=1, tool_calls=[])
    assert after_act(state) == "act"


def test_act_routes_to_verify_when_all_done() -> None:
    plan = [{"id": "1", "text": "a", "status": "done"}]
    state = _state(plan=plan, step_index=1, tool_calls=[])
    assert after_act(state) == "verify"


def test_act_routes_to_verify_on_error() -> None:
    state = _state(plan=[], step_index=0, tool_calls=[], error="boom")
    assert after_act(state) == "verify"


def test_verify_retry_on_failure() -> None:
    state = _state(verify_passed=False, verify_retries=0, stopped=False)
    assert after_verify(state) == "act"


def test_verify_no_retry_after_max() -> None:
    state = _state(verify_passed=False, verify_retries=2, stopped=False)
    assert after_verify(state) == "report"


def test_verify_passes_goes_to_report() -> None:
    state = _state(verify_passed=True)
    assert after_verify(state) == "report"


# ── Approval gates ────────────────────────────────────────────────────────────


def test_needs_approval_delete_file() -> None:
    assert needs_approval("delete_file", {"path": "foo.py"}) is True


def test_needs_approval_safe_run_command() -> None:
    assert needs_approval("run_command", {"command": "pytest"}) is False


def test_needs_approval_dangerous_run_command() -> None:
    assert needs_approval("run_command", {"command": "rm -rf dist"}) is True


def test_needs_approval_pip_install() -> None:
    assert needs_approval("run_command", {"command": "pip install requests"}) is True


def test_needs_approval_read_file() -> None:
    assert needs_approval("read_file", {"path": "foo.py"}) is False


# ── Loop detection ────────────────────────────────────────────────────────────


def test_loop_detection_raises_after_max() -> None:
    counts: dict[str, int] = {}
    for _ in range(3):
        check_loop(counts, "key1")
    with pytest.raises(ToolError, match="Loop detected"):
        check_loop(counts, "key1")


def test_loop_detection_different_keys_ok() -> None:
    counts: dict[str, int] = {}
    for _ in range(3):
        check_loop(counts, "key1")
    # Different key should not raise
    check_loop(counts, "key2")


# ── Tool dispatch ─────────────────────────────────────────────────────────────


def test_read_file_returns_content(tmp_path: Path) -> None:
    f = tmp_path / "hello.txt"
    f.write_text("hello world", encoding="utf-8")
    assert read_file(tmp_path, "hello.txt") == "hello world"


def test_read_file_missing_raises(tmp_path: Path) -> None:
    with pytest.raises(ToolError):
        read_file(tmp_path, "missing.txt")


def test_read_file_path_traversal_raises(tmp_path: Path) -> None:
    with pytest.raises(ToolError):
        read_file(tmp_path, "../etc/passwd")


def test_search_files_finds_pattern(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("def hello(): pass", encoding="utf-8")
    result = search_files(tmp_path, "hello")
    assert "hello" in result


def test_edit_file_find_replace(tmp_path: Path) -> None:
    f = tmp_path / "code.py"
    f.write_text("x = 1\n", encoding="utf-8")
    edit_file(tmp_path, "code.py", "x = 1", "x = 2")
    assert f.read_text(encoding="utf-8") == "x = 2\n"


def test_edit_file_find_not_found_raises(tmp_path: Path) -> None:
    f = tmp_path / "code.py"
    f.write_text("x = 1\n", encoding="utf-8")
    with pytest.raises(ToolError, match="not found"):
        edit_file(tmp_path, "code.py", "y = 99", "y = 100")


def test_repo_map_lists_files(tmp_path: Path) -> None:
    (tmp_path / "main.py").write_text("pass", encoding="utf-8")
    (tmp_path / "README.md").write_text("# hi", encoding="utf-8")
    result = repo_map(tmp_path)
    assert "main.py" in result
    assert "README.md" in result


def test_dispatch_unknown_tool_raises(tmp_path: Path) -> None:
    with pytest.raises(ToolError, match="Unknown tool"):
        dispatch("nonexistent_tool", {}, tmp_path)


# ── JSON schema validation and retry ─────────────────────────────────────────


def test_fake_model_returns_parseable_json() -> None:
    model = FakeModel()
    result = model.generate(system="test", prompt=json.dumps({"mode": "ask"}), model_id="local")
    parsed = json.loads(result.text)
    assert isinstance(parsed, dict)


# ── Memory save/load ──────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_memory_save_and_load(tmp_path: Path) -> None:
    from harbor_backend.db import Database

    db = Database(tmp_path / "harbor.db")
    await db.connect()
    store = MemoryStore(db)
    await store.save("/my/project", "Use pytest for tests.", "2024-01-01T00:00:00Z")
    facts = await store.load("/my/project")
    assert len(facts) == 1
    assert facts[0]["fact"] == "Use pytest for tests."
    await db.close()


@pytest.mark.asyncio
async def test_memory_delete(tmp_path: Path) -> None:
    from harbor_backend.db import Database

    db = Database(tmp_path / "harbor.db")
    await db.connect()
    store = MemoryStore(db)
    await store.save("/proj", "fact1", "2024-01-01T00:00:00Z")
    all_facts = await store.list_all("/proj")
    assert len(all_facts) == 1
    fact_id = all_facts[0]["id"]
    await store.delete(fact_id)
    assert await store.load("/proj") == []
    await db.close()


# ── Integration: agent route with fake model ──────────────────────────────────


def test_agent_memory_list_empty(tmp_path: Path) -> None:
    root = tmp_path / "repo"
    root.mkdir()
    with _client(tmp_path / "data") as client:
        resp = client.get(
            "/api/v1/agent/memory",
            headers=auth_header(),
            params={"root": str(root)},
        )
        assert resp.status_code == 200
        assert resp.json()["facts"] == []


def test_agent_memory_add_and_list(tmp_path: Path) -> None:
    root = tmp_path / "repo"
    root.mkdir()
    with _client(tmp_path / "data") as client:
        add = client.post(
            "/api/v1/agent/memory",
            headers=auth_header(),
            json={"root": str(root), "fact": "Use black for formatting."},
        )
        assert add.status_code == 200
        listed = client.get(
            "/api/v1/agent/memory",
            headers=auth_header(),
            params={"root": str(root)},
        )
        assert any("black" in f.get("fact", "") for f in listed.json()["facts"])


def test_agent_memory_delete(tmp_path: Path) -> None:
    root = tmp_path / "repo"
    root.mkdir()
    with _client(tmp_path / "data") as client:
        client.post(
            "/api/v1/agent/memory",
            headers=auth_header(),
            json={"root": str(root), "fact": "Delete me."},
        )
        listed = client.get(
            "/api/v1/agent/memory", headers=auth_header(), params={"root": str(root)}
        )
        fact_id = listed.json()["facts"][0]["id"]
        del_resp = client.delete(f"/api/v1/agent/memory/{fact_id}", headers=auth_header())
        assert del_resp.status_code == 200
        after = client.get(
            "/api/v1/agent/memory", headers=auth_header(), params={"root": str(root)}
        )
        assert after.json()["facts"] == []


def test_agent_stop_unknown_run(tmp_path: Path) -> None:
    with _client(tmp_path / "data") as client:
        resp = client.post("/api/v1/agent/unknown-run-id/stop", headers=auth_header())
        assert resp.status_code == 200
        assert resp.json()["stopped"] is False


# ── Per-node error handling and structured errors (regression) ────────────────


def test_classify_error_ollama_unavailable() -> None:
    from harbor_backend.agent.errors import classify_error

    exc = ConnectionRefusedError("connection refused")
    info = classify_error(exc)
    assert info["type"] == "ollama_unavailable"
    assert "ollama serve" in info["fix"]


def test_classify_error_timeout() -> None:
    from harbor_backend.agent.errors import classify_error

    exc = TimeoutError("read timeout")
    info = classify_error(exc)
    assert info["type"] == "timeout"
    assert "retry" in info["fix"].lower()


def test_classify_error_model_not_pulled() -> None:
    from harbor_backend.agent.errors import classify_error

    exc = RuntimeError("model 'qwen2.5:7b' not found, pull it first")
    info = classify_error(exc)
    assert info["type"] == "model_not_pulled"
    assert "ollama pull" in info["fix"]


def test_classify_error_vram_oom() -> None:
    from harbor_backend.agent.errors import classify_error

    exc = RuntimeError("CUDA out of memory")
    info = classify_error(exc)
    assert info["type"] == "vram_oom"


def test_classify_error_generic() -> None:
    from harbor_backend.agent.errors import classify_error

    exc = ValueError("something unexpected")
    info = classify_error(exc)
    assert "type" in info
    assert "message" in info
    assert "fix" in info


def test_make_stage_error_event_structure() -> None:
    from harbor_backend.agent.errors import make_stage_error_event

    exc = TimeoutError("timed out")
    event = make_stage_error_event("gather", exc)
    assert event["stage"] == "gather"
    assert event["errorType"] == "timeout"
    assert "message" in event
    assert "fix" in event


def test_log_stage_error_writes_log(tmp_path: Path) -> None:
    os.environ["APPDATA"] = str(tmp_path)
    # Reset cached logger so it picks up the new APPDATA
    import logging

    logger = logging.getLogger("harbor.agent")
    for h in list(logger.handlers):
        logger.removeHandler(h)
    from harbor_backend.agent.errors import log_stage_error

    log_stage_error("classify", RuntimeError("boom"), "run-123")
    log_path = tmp_path / "Harbor" / "logs" / "agent.log"
    assert log_path.exists()
    content = log_path.read_text(encoding="utf-8")
    assert "classify" in content
    assert "run-123" in content


def test_classify_node_recovers_from_model_error(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _classify_node
    from harbor_backend.providers.engines import GenerateResult

    class BrokenModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            raise TimeoutError("simulated timeout")

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _classify_node(BrokenModel(), emit)  # type: ignore[arg-type]
    result = node(_state())
    assert "is_task" in result
    assert "mode" in result
    assert any(e == "stage_error" for e, _ in events)
    stage_err = next(d for e, d in events if e == "stage_error")
    assert stage_err["stage"] == "classify"
    assert stage_err["errorType"] == "timeout"


def test_gather_node_recovers_from_model_error(tmp_path: Path) -> None:
    """Gather no longer calls the model (FIX D), so a broken model is irrelevant.
    It must still return context_chunks from the cached overview."""
    from harbor_backend.agent.graph import _gather_node
    from harbor_backend.providers.engines import GenerateResult

    class BrokenModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            raise ConnectionRefusedError("connection refused")

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _gather_node(BrokenModel(), emit)  # type: ignore[arg-type]
    result = node(_state(root=str(tmp_path), goal="test goal", rules=""))
    assert "context_chunks" in result
    # Gather no longer calls the model, so no stage_error from model failure.
    # It must return at least the overview chunk.
    assert len(result["context_chunks"]) >= 1


def test_plan_node_recovers_from_model_error(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _plan_node
    from harbor_backend.providers.engines import GenerateResult

    class BrokenModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            raise RuntimeError("model not found")

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _plan_node(BrokenModel(), emit)  # type: ignore[arg-type]
    result = node(_state(goal="test", criteria=[], context_chunks=[], rules=""))
    assert result.get("plan") == []
    assert any(e == "stage_error" for e, _ in events)


def test_act_node_model_error_routes_to_verify(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _act_node
    from harbor_backend.providers.engines import GenerateResult

    class BrokenModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            raise TimeoutError("timeout")

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _act_node(BrokenModel(), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "do something",
            "status": "pending",
            "type": "",
            "path": "",
            "command": "",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        }
    ]
    result = node(
        _state(root=str(tmp_path), plan=plan, step_index=0, context_chunks=[], rules="", goal="g")
    )
    # FIX 3: act node advances step_index on error so independent steps can continue
    assert result.get("stage") in {"act", "verify"}
    assert any(e == "stage_error" for e, _ in events)
    assert result["plan"][0]["status"] == "failed"


def test_tool_error_does_not_crash_run(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _act_node
    from harbor_backend.providers.engines import GenerateResult

    class ToolCallModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            return GenerateResult(
                text=json.dumps({"tool": "read_file", "args": {"path": "nonexistent.txt"}}),
                prompt_tokens=1,
                completion_tokens=1,
            )

    events: list[tuple[str, dict]] = []

    def emit(event: str, data: dict) -> None:  # type: ignore[type-arg]
        events.append((event, data))

    node = _act_node(ToolCallModel(), emit)
    plan = [
        {
            "id": "1",
            "text": "read a file",
            "status": "pending",
            "type": "",
            "path": "",
            "command": "",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        }
    ]
    result = node(
        _state(root=str(tmp_path), plan=plan, step_index=0, context_chunks=[], rules="", goal="g")
    )
    assert result.get("stage") in {"act", "verify"}
    assert any(e == "tool_call" for e, _ in events)
    assert result["plan"][0]["status"] == "failed"


def test_json_retry_on_empty_parse() -> None:
    from harbor_backend.agent.graph import _gen
    from harbor_backend.providers.engines import GenerateResult

    call_count = 0

    class RetryModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                return GenerateResult(text="not json at all", prompt_tokens=1, completion_tokens=1)
            return GenerateResult(text='{"is_task": false}', prompt_tokens=1, completion_tokens=1)

    parsed, pt, ct = _gen(RetryModel(), "system", "prompt", "")
    assert call_count == 2
    assert parsed == {"is_task": False}


def test_json_retry_falls_back_to_empty_dict() -> None:
    from harbor_backend.agent.graph import _gen
    from harbor_backend.providers.engines import GenerateResult

    class AlwaysBadModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            return GenerateResult(text="not json", prompt_tokens=1, completion_tokens=1)

    parsed, pt, ct = _gen(AlwaysBadModel(), "system", "prompt", "")
    assert parsed == {}
    assert pt >= 0
    assert ct >= 0


def test_stage_error_event_has_required_fields() -> None:
    from harbor_backend.agent.errors import make_stage_error_event

    for exc_type, exc in [
        (ConnectionRefusedError, ConnectionRefusedError("refused")),
        (TimeoutError, TimeoutError("timeout")),
        (RuntimeError, RuntimeError("CUDA out of memory")),
        (ValueError, ValueError("bad value")),
    ]:
        event = make_stage_error_event("test_stage", exc)
        assert "stage" in event
        assert "errorType" in event
        assert "message" in event
        assert "fix" in event
        assert event["stage"] == "test_stage"


def test_sse_helper_produces_valid_format() -> None:
    from harbor_backend.agent.routes import _sse

    result = _sse(
        "stage_error",
        {"stage": "gather", "errorType": "timeout", "message": "timed out", "fix": "retry"},
    )
    assert result.startswith("event: stage_error\n")
    assert "data: " in result
    assert result.endswith("\n\n")
    data_line = [l for l in result.splitlines() if l.startswith("data: ")][0]
    parsed = json.loads(data_line[6:])
    assert parsed["stage"] == "gather"
    assert parsed["errorType"] == "timeout"
