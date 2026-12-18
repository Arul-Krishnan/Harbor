"""Tests for Step 2-5 fixes: plan parsing, empty-plan fallback, goal-check, overview cache."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from harbor_backend.agent.graph import (
    _direct_impl_step,
    _is_ambiguous,
    _parse_steps,
    _requires_file_change,
    _strip_think,
)
from harbor_backend.agent.project_overview import (
    build_overview,
    get_overview,
    invalidate,
    overview_as_context,
)
from harbor_backend.providers.engines import GenerateResult

# ── _strip_think ──────────────────────────────────────────────────────────────


def test_strip_think_removes_closed_block() -> None:
    text = '<think>some reasoning</think>{"steps": []}'
    assert _strip_think(text) == '{"steps": []}'


def test_strip_think_removes_open_block() -> None:
    text = "<think>reasoning that never closes"
    assert _strip_think(text) == ""


def test_strip_think_noop_on_clean_json() -> None:
    text = '{"is_task": true}'
    assert _strip_think(text) == text


def test_strip_think_case_insensitive() -> None:
    text = "<THINK>hidden</THINK>result"
    assert _strip_think(text) == "result"


# ── _parse_steps ──────────────────────────────────────────────────────────────


def test_parse_steps_dict_with_text() -> None:
    raw = [{"id": "1", "text": "Create src/layout.tsx"}]
    steps = _parse_steps(raw)
    assert len(steps) == 1
    assert steps[0]["text"] == "Create src/layout.tsx"


def test_parse_steps_dict_with_description() -> None:
    raw = [{"id": "1", "description": "Create layout file"}]
    steps = _parse_steps(raw)
    assert steps[0]["text"] == "Create layout file"


def test_parse_steps_dict_with_action_target() -> None:
    raw = [{"id": "1", "action": "create_file", "target": "src/layout.tsx"}]
    steps = _parse_steps(raw)
    assert "create_file" in steps[0]["text"]
    assert "src/layout.tsx" in steps[0]["text"]


def test_parse_steps_string_items() -> None:
    raw = ["Create layout.tsx", "Add styles"]
    steps = _parse_steps(raw)
    assert len(steps) == 2
    assert steps[0]["text"] == "Create layout.tsx"
    assert steps[1]["id"] == "2"


def test_parse_steps_mixed() -> None:
    raw = [{"id": "1", "text": "step one"}, "step two"]
    steps = _parse_steps(raw)
    assert len(steps) == 2


def test_parse_steps_empty_list() -> None:
    assert _parse_steps([]) == []


def test_parse_steps_skips_empty_strings() -> None:
    raw = ["", "  ", "real step"]
    steps = _parse_steps(raw)
    assert len(steps) == 1
    assert steps[0]["text"] == "real step"


# ── _requires_file_change ─────────────────────────────────────────────────────


def test_requires_file_change_create() -> None:
    assert _requires_file_change("create layout.tsx file and design patterns") is True


def test_requires_file_change_add() -> None:
    assert _requires_file_change("add a Button component with variants") is True


def test_requires_file_change_implement() -> None:
    assert _requires_file_change("implement authentication") is True


def test_requires_file_change_question() -> None:
    assert _requires_file_change("what is the purpose of this file?") is False


def test_requires_file_change_explain() -> None:
    assert _requires_file_change("explain how the router works") is False


# ── _is_ambiguous ─────────────────────────────────────────────────────────────


def test_is_ambiguous_clear_action() -> None:
    assert _is_ambiguous("create layout.tsx file") is False


def test_is_ambiguous_which_file() -> None:
    assert _is_ambiguous("which file should I edit?") is True


def test_is_ambiguous_no_action_verb() -> None:
    assert _is_ambiguous("layout patterns") is True


# ── _direct_impl_step ─────────────────────────────────────────────────────────


def test_direct_impl_step_returns_one_step() -> None:
    steps = _direct_impl_step("create layout.tsx")
    assert len(steps) == 1
    assert steps[0]["id"] == "1"
    assert "create layout.tsx" in steps[0]["text"]
    assert steps[0]["status"] == "pending"


# ── Plan node retry + fallback (unit) ─────────────────────────────────────────


def test_plan_node_retries_on_empty_steps(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _plan_node
    from harbor_backend.agent.state import AgentState

    call_count = 0

    class RetryModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            if call_count <= 2:  # first call + retry both return empty
                return GenerateResult(text='{"steps": []}', prompt_tokens=1, completion_tokens=1)
            return GenerateResult(
                text='{"steps": [{"id": "1", "text": "Create src/layout.tsx"}]}',
                prompt_tokens=1,
                completion_tokens=1,
            )

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "create layout.tsx",
        "mode": "agent",
        "model_id": "",
        "goal": "create layout.tsx file",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
        "stopped": False,
        "paused": False,
        "stage": "plan",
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
    node = _plan_node(RetryModel(), emit)  # type: ignore[arg-type]
    result = node(state)
    # After 2 empty attempts, fallback to direct implementation
    assert len(result["plan"]) >= 1
    plan_texts = [s["text"] for s in result["plan"]]
    assert any("layout.tsx" in t.lower() or "implement" in t.lower() for t in plan_texts)


def test_plan_node_fallback_on_persistent_empty(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _plan_node
    from harbor_backend.agent.state import AgentState

    class AlwaysEmptyModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            return GenerateResult(text='{"steps": []}', prompt_tokens=1, completion_tokens=1)

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "create layout.tsx",
        "mode": "agent",
        "model_id": "",
        "goal": "create layout.tsx file",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
        "stopped": False,
        "paused": False,
        "stage": "plan",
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
    node = _plan_node(AlwaysEmptyModel(), emit)  # type: ignore[arg-type]
    result = node(state)
    # Must fall back to direct implementation — never produce 0 steps for action tasks
    assert len(result["plan"]) == 1
    assert "Implement directly" in result["plan"][0]["text"]


def test_plan_node_no_fallback_for_question(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _plan_node
    from harbor_backend.agent.state import AgentState

    class AlwaysEmptyModel:
        engine = "fake"

        def generate(self, *, system: str, prompt: str, model_id: str) -> GenerateResult:
            return GenerateResult(text='{"steps": []}', prompt_tokens=1, completion_tokens=1)

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "what is this?",
        "mode": "agent",
        "model_id": "",
        "goal": "explain the architecture",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
        "stopped": False,
        "paused": False,
        "stage": "plan",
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
    node = _plan_node(AlwaysEmptyModel(), emit)  # type: ignore[arg-type]
    result = node(state)
    # Non-action goal: empty plan is acceptable
    assert result["plan"] == []


def test_plan_node_think_block_stripped(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _plan_node
    from harbor_backend.agent.state import AgentState

    class ThinkModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            text = '<think>Let me think...</think>{"steps": [{"id": "1", "text": "Create layout.tsx"}]}'
            return GenerateResult(text=text, prompt_tokens=1, completion_tokens=1)

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "create layout.tsx",
        "mode": "agent",
        "model_id": "",
        "goal": "create layout.tsx file",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
        "stopped": False,
        "paused": False,
        "stage": "plan",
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
    node = _plan_node(ThinkModel(), emit)  # type: ignore[arg-type]
    result = node(state)
    assert len(result["plan"]) == 1
    assert result["plan"][0]["text"] == "Create layout.tsx"


def test_plan_node_truncated_json_fallback(tmp_path: Path) -> None:
    """Truncated JSON (num_predict cut off) triggers retry then fallback."""
    from harbor_backend.agent.graph import _plan_node
    from harbor_backend.agent.state import AgentState

    class TruncatedModel:
        engine = "fake"

        def generate(self, *, system: str, prompt: str, model_id: str) -> GenerateResult:
            # Simulates output cut off mid-JSON
            return GenerateResult(
                text='{"steps": [{"id": "1", "text": "Create src/layout.tsx"',
                prompt_tokens=1,
                completion_tokens=1,
            )

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "create layout.tsx",
        "mode": "agent",
        "model_id": "",
        "goal": "create layout.tsx file",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
        "stopped": False,
        "paused": False,
        "stage": "plan",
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
    node = _plan_node(TruncatedModel(), emit)  # type: ignore[arg-type]
    result = node(state)
    # Fallback must produce at least one step
    assert len(result["plan"]) >= 1


# ── Project overview cache ────────────────────────────────────────────────────


def test_build_overview_vite_project(tmp_path: Path) -> None:
    (tmp_path / "vite.config.ts").write_text("export default {}", encoding="utf-8")
    (tmp_path / "tsconfig.json").write_text("{}", encoding="utf-8")
    (tmp_path / "package.json").write_text(
        '{"scripts": {"dev": "vite", "build": "vite build"}}', encoding="utf-8"
    )
    # With no src/ dir, hint falls back to src/Layout.tsx
    ov = build_overview(tmp_path)
    assert ov["framework"] == "vite"
    assert ov["has_ts"] is True
    assert "layout" in ov["layout_hint"].lower()
    assert "dev" in ov["scripts"]


def test_build_overview_vite_with_src(tmp_path: Path) -> None:
    (tmp_path / "vite.config.ts").write_text("export default {}", encoding="utf-8")
    (tmp_path / "src").mkdir()
    ov = build_overview(tmp_path)
    assert ov["framework"] == "vite"
    assert ov["layout_hint"] == "src/layouts/Layout.tsx"


def test_build_overview_nextjs_project(tmp_path: Path) -> None:
    (tmp_path / "next.config.js").write_text("module.exports = {}", encoding="utf-8")
    (tmp_path / "app").mkdir()
    ov = build_overview(tmp_path)
    assert ov["framework"] == "nextjs"
    assert ov["layout_hint"] == "app/layout.tsx"


def test_get_overview_caches_result(tmp_path: Path) -> None:
    (tmp_path / "vite.config.ts").write_text("", encoding="utf-8")
    ov1 = get_overview(tmp_path)
    ov2 = get_overview(tmp_path)
    assert ov1 is ov2  # same object from cache


def test_invalidate_clears_cache(tmp_path: Path) -> None:
    (tmp_path / "vite.config.ts").write_text("", encoding="utf-8")
    ov1 = get_overview(tmp_path)
    invalidate(tmp_path)
    ov2 = get_overview(tmp_path)
    assert ov1 is not ov2  # rebuilt after invalidation


def test_overview_as_context_contains_key_fields(tmp_path: Path) -> None:
    (tmp_path / "vite.config.ts").write_text("", encoding="utf-8")
    (tmp_path / "tsconfig.json").write_text("{}", encoding="utf-8")
    text = overview_as_context(tmp_path)
    assert "Framework:" in text
    assert "layout_hint" in text.lower() or "Layout file" in text
    assert "TypeScript:" in text


def test_overview_as_context_structure_depth(tmp_path: Path) -> None:
    src = tmp_path / "src" / "components"
    src.mkdir(parents=True)
    (src / "Button.tsx").write_text("", encoding="utf-8")
    text = overview_as_context(tmp_path)
    assert "src" in text


# ── Clarify node skips model call for clear actions ───────────────────────────


def test_clarify_node_skips_model_for_clear_action(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _clarify_node
    from harbor_backend.agent.state import AgentState

    call_count = 0

    class CountingModel:
        engine = "fake"

        def generate(self, *, system: str, prompt: str, model_id: str) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            return GenerateResult(text='{"needed": false}', prompt_tokens=1, completion_tokens=1)

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "create layout.tsx",
        "mode": "agent",
        "model_id": "",
        "goal": "create layout.tsx file and design patterns",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
        "stopped": False,
        "paused": False,
        "stage": "clarify",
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
    node = _clarify_node(CountingModel(), emit)  # type: ignore[arg-type]
    result = node(state)
    assert result["clarify_needed"] is False
    assert call_count == 0  # no model call for unambiguous action


def test_clarify_node_calls_model_for_ambiguous(tmp_path: Path) -> None:
    from harbor_backend.agent.graph import _clarify_node
    from harbor_backend.agent.state import AgentState

    call_count = 0

    class CountingModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            return GenerateResult(
                text='{"needed": false, "question": ""}', prompt_tokens=1, completion_tokens=1
            )

    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "which file should I edit?",
        "mode": "agent",
        "model_id": "",
        "goal": "which file should I edit?",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
        "stopped": False,
        "paused": False,
        "stage": "clarify",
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
    node = _clarify_node(CountingModel(), emit)  # type: ignore[arg-type]
    node(state)
    assert call_count == 1  # model called for ambiguous request


# ── FakeModel agent graph integration (regression for "0 steps planned") ──────


def test_fake_model_returns_plan_for_action_prompt(tmp_path: Path) -> None:
    """FakeModel must return a non-empty plan for action tasks (Phase 2 regression)."""
    from harbor_backend.agent.graph import _plan_node
    from harbor_backend.agent.state import AgentState
    from harbor_backend.orchestration.graph import FakeModel

    model = FakeModel()
    events: list[tuple[str, dict[str, Any]]] = []

    def emit(event: str, data: dict[str, Any]) -> None:
        events.append((event, data))

    state: AgentState = {
        "run_id": "t",
        "root": str(tmp_path),
        "prompt": "create layout.tsx file and design patterns",
        "mode": "agent",
        "model_id": "",
        "goal": "create layout.tsx file and design patterns",
        "criteria": ["File exists"],
        "context_chunks": [],
        "rules": "",
        "stopped": False,
        "paused": False,
        "stage": "plan",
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
    node = _plan_node(model, emit)  # type: ignore[arg-type]
    result = node(state)
    # Must produce at least one step — never 0 for action tasks
    assert len(result["plan"]) >= 1, f"Expected plan steps, got: {result['plan']}"
    plan_event = next((d for e, d in events if e == "plan"), None)
    assert plan_event is not None
    assert len(plan_event["steps"]) >= 1


def test_fake_model_does_not_break_chat_service_edit(tmp_path: Path) -> None:
    """FakeModel must still return edit response for chat service mode=edit calls."""
    import json as _json

    from harbor_backend.orchestration.graph import FakeModel

    model = FakeModel()
    # Chat service sends {"mode": "edit", "prompt": "...", "context": "..."}
    result = model.generate(
        system="Reply with JSON",
        prompt=_json.dumps(
            {"mode": "edit", "prompt": "Replace the first line.", "context": "README.md\nold\n"}
        ),
        model_id="",
    )
    parsed = _json.loads(result.text)
    assert parsed.get("path") == "README.md"
    assert parsed.get("find") == "old"
    assert parsed.get("replace") == "Harbor local edit"


def test_fake_model_classify_returns_is_task_for_action(tmp_path: Path) -> None:
    """FakeModel classify stage: raw action prompt → is_task=True."""
    import json as _json

    from harbor_backend.orchestration.graph import FakeModel

    model = FakeModel()
    result = model.generate(
        system="classify",
        prompt="create layout.tsx file and design patterns",
        model_id="",
    )
    parsed = _json.loads(result.text)
    assert parsed.get("is_task") is True
    assert parsed.get("mode") == "agent"


def test_fake_model_orchestration_not_broken(tmp_path: Path) -> None:
    """FakeModel orchestration workflow: Role: prompt → continue=True."""
    import json as _json

    from harbor_backend.orchestration.graph import FakeModel

    model = FakeModel()
    result = model.generate(
        system="Stay on this computer.",
        prompt="Role: planner. Folder: notes-api. Plan: . Design: . Return a JSON object with these keys: note.",
        model_id="",
    )
    parsed = _json.loads(result.text)
    assert parsed.get("continue") is True
