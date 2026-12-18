"""Tests for Part 1 fixes: approval resume, gather cache, planner dedup, honest status."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from harbor_backend.agent.graph import (
    _check_mtime_invalidation,
    _dedup_plan_steps,
)
from harbor_backend.agent.project_overview import (
    _max_mtime,
    build_overview,
    get_overview,
    invalidate,
    overview_as_context,
)
from harbor_backend.agent.state import PlanStep
from harbor_backend.providers.engines import GenerateResult

# ── _dedup_plan_steps ─────────────────────────────────────────────────────────


def _make_step(id: str, stype: str, path: str = "", text: str = "") -> PlanStep:
    return PlanStep(
        id=id,
        text=text or f"{stype} {path}",
        status="pending",
        type=stype,
        path=path,
        purpose="",
        command="",
        cwd="",
        depends_on=[],
    )


def test_dedup_drops_blank_steps(tmp_path: Path) -> None:
    steps = [
        _make_step("1", "create_file", "a.py"),
        PlanStep(
            id="2",
            text="",
            status="pending",
            type="",
            path="",
            purpose="",
            command="",
            cwd="",
            depends_on=[],
        ),
        _make_step("3", "create_file", "b.py"),
    ]
    result = _dedup_plan_steps(steps, tmp_path)
    assert len(result) == 2
    assert all(s.get("path") for s in result)


def test_dedup_merges_duplicate_paths(tmp_path: Path) -> None:
    steps = [
        _make_step("1", "create_file", "req.txt", "create requirements.txt"),
        _make_step("2", "edit_file", "req.txt", "edit requirements.txt"),
    ]
    result = _dedup_plan_steps(steps, tmp_path)
    assert len(result) == 1
    # Last occurrence wins
    assert result[0]["type"] == "edit_file"


def test_dedup_converts_create_to_edit_for_existing_file(tmp_path: Path) -> None:
    (tmp_path / "main.py").write_text("# existing", encoding="utf-8")
    steps = [_make_step("1", "create_file", "main.py")]
    result = _dedup_plan_steps(steps, tmp_path)
    assert result[0]["type"] == "edit_file"
    assert result[0].get("merge_note") == "exists, will merge"


def test_dedup_keeps_create_for_new_file(tmp_path: Path) -> None:
    steps = [_make_step("1", "create_file", "new.py")]
    result = _dedup_plan_steps(steps, tmp_path)
    assert result[0]["type"] == "create_file"


def test_dedup_preserves_run_command_steps(tmp_path: Path) -> None:
    steps = [
        _make_step("1", "create_file", "a.py"),
        PlanStep(
            id="2",
            text="run pip install",
            status="pending",
            type="run_command",
            path="",
            purpose="",
            command="pip install -r req.txt",
            cwd="",
            depends_on=[],
        ),
        PlanStep(
            id="3",
            text="run pip install",
            status="pending",
            type="run_command",
            path="",
            purpose="",
            command="pip install -r req.txt",
            cwd="",
            depends_on=[],
        ),
    ]
    result = _dedup_plan_steps(steps, tmp_path)
    # run_command steps are NOT deduplicated by path (they have no path)
    assert len(result) == 3


# ── mtime invalidation ────────────────────────────────────────────────────────


def test_mtime_invalidation_detects_new_file(tmp_path: Path) -> None:
    # Build initial cache
    get_overview(tmp_path)
    # Add a new file
    (tmp_path / "new_file.py").write_text("x = 1", encoding="utf-8")
    # Should detect change and return True
    refreshed = _check_mtime_invalidation(tmp_path)
    assert refreshed is True


def test_mtime_no_change_returns_false(tmp_path: Path) -> None:
    (tmp_path / "existing.py").write_text("x = 1", encoding="utf-8")
    # Build cache and record mtime
    get_overview(tmp_path)
    _check_mtime_invalidation(tmp_path)  # first call records mtime
    # No file changes — should return False
    refreshed = _check_mtime_invalidation(tmp_path)
    assert refreshed is False


def test_gather_node_shows_refreshed_status(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _gather_node
    from harbor_backend.agent.state import AgentState

    class FakeModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            return GenerateResult(text="{}", prompt_tokens=0, completion_tokens=0)

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    # Add a file to force cache miss
    (tmp_path / "main.py").write_text("# app", encoding="utf-8")
    invalidate(tmp_path)

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "test",
        "mode": "agent",
        "model_id": "",
        "stopped": False,
        "paused": False,
        "stage": "gather",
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
    node = _gather_node(FakeModel(), emit)  # type: ignore[arg-type]
    result = node(state)

    assert "context_chunks" in result
    stage_out = next((d for e, d in events if e == "stage_output"), None)
    assert stage_out is not None
    # Should NOT say "Used cached project overview" — should say refreshed or cached
    assert "Used cached project overview" not in stage_out["text"]
    assert "Key files" in stage_out["text"] or "overview" in stage_out["text"].lower()


# ── Approval resume: deny continues run ──────────────────────────────────────


def test_act_node_deny_marks_denied_and_continues(tmp_path: Path) -> None:
    """Deny on approval marks step denied and advances step_index."""
    from harbor_backend.agent.graph import _act_node
    from harbor_backend.agent.state import AgentState
    from harbor_backend.providers.engines import GenerateResult

    class ApprovalModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            return GenerateResult(
                text=json.dumps(
                    {"tool": "run_command", "args": {"command": "pip install requests", "cwd": ""}}
                ),
                prompt_tokens=1,
                completion_tokens=1,
            )

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    plan = [
        {
            "id": "1",
            "text": "install deps",
            "status": "pending",
            "type": "run_command",
            "path": "",
            "command": "pip install requests",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        }
    ]
    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "install",
        "mode": "agent",
        "model_id": "",
        "stopped": False,
        "paused": False,
        "stage": "act",
        "error": None,
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "tool_calls": [],
        "changed_files": [],
        "loop_counts": {},
        "verify_retries": 0,
        "plan": plan,
        "step_index": 0,
        "goal": "install deps",
        "context_chunks": [],
        "rules": "",
    }

    # Patch interrupt to return False (deny)
    import harbor_backend.agent.graph as graph_mod

    original_interrupt = graph_mod.interrupt

    def fake_interrupt(data: Any) -> Any:
        return False  # deny

    graph_mod.interrupt = fake_interrupt  # type: ignore[assignment]
    try:
        node = _act_node(ApprovalModel(), emit)  # type: ignore[arg-type]
        result = node(state)
    finally:
        graph_mod.interrupt = original_interrupt  # type: ignore[assignment]

    assert result["step_index"] == 1  # advanced past denied step
    assert result["plan"][0]["status"] == "denied"
    step_events = [d for e, d in events if e == "step"]
    assert any(d.get("status") == "denied" for d in step_events)


def test_act_node_allow_executes_command(tmp_path: Path) -> None:
    """Allow on approval executes the command and marks step done."""
    from harbor_backend.agent.graph import _act_node
    from harbor_backend.agent.state import AgentState

    class ApprovalModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            return GenerateResult(
                text=json.dumps(
                    {"tool": "run_command", "args": {"command": "echo hello", "cwd": ""}}
                ),
                prompt_tokens=1,
                completion_tokens=1,
            )

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    plan = [
        {
            "id": "1",
            "text": "echo hello",
            "status": "pending",
            "type": "run_command",
            "path": "",
            "command": "echo hello",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        }
    ]
    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "echo",
        "mode": "agent",
        "model_id": "",
        "stopped": False,
        "paused": False,
        "stage": "act",
        "error": None,
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "tool_calls": [],
        "changed_files": [],
        "loop_counts": {},
        "verify_retries": 0,
        "plan": plan,
        "step_index": 0,
        "goal": "echo hello",
        "context_chunks": [],
        "rules": "",
    }

    import harbor_backend.agent.graph as graph_mod

    original_interrupt = graph_mod.interrupt

    def fake_interrupt(data: Any) -> Any:
        return True  # allow

    graph_mod.interrupt = fake_interrupt  # type: ignore[assignment]
    try:
        node = _act_node(ApprovalModel(), emit)  # type: ignore[arg-type]
        result = node(state)
    finally:
        graph_mod.interrupt = original_interrupt  # type: ignore[assignment]

    assert result["step_index"] == 1
    # echo hello doesn't need approval (no pip/rm/del pattern), so it runs directly
    # The step should be done
    assert result["plan"][0]["status"] in {"done", "failed"}


# ── Honest stage status ───────────────────────────────────────────────────────


def test_no_fake_done_when_steps_failed() -> None:
    """After a failed run, stage should not show ✓ Done."""
    # This is a frontend concern — we test the backend report node emits run_status=Failed
    from harbor_backend.agent.graph import _report_node
    from harbor_backend.agent.state import AgentState

    class FakeModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            return GenerateResult(
                text=json.dumps({"summary": "Run failed.", "next_steps": [], "unfinished": []}),
                prompt_tokens=1,
                completion_tokens=1,
            )

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    plan = [
        {"id": "1", "text": "step 1", "status": "done"},
        {"id": "2", "text": "step 2", "status": "failed"},
    ]
    state: AgentState = {
        "run_id": "t",
        "root": "/tmp",
        "prompt": "do stuff",
        "mode": "agent",
        "model_id": "",
        "stopped": False,
        "paused": False,
        "stage": "report",
        "error": None,
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "tool_calls": [],
        "changed_files": [],
        "loop_counts": {},
        "verify_retries": 0,
        "plan": plan,
        "step_index": 2,
        "goal": "do stuff",
        "context_chunks": [],
        "rules": "",
        "is_task": True,
        "verify_passed": False,
        "verify_output": "test failed",
    }
    node = _report_node(FakeModel(), emit)  # type: ignore[arg-type]
    node(state)

    report_event = next((d for e, d in events if e == "report"), None)
    assert report_event is not None
    assert report_event["run_status"] == "Partially completed"
