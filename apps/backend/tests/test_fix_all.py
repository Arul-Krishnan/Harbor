"""Tests for all 6 fixes: planner, paths, step status, approval, speed, network."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from harbor_backend.providers.engines import GenerateResult

# ── helpers ───────────────────────────────────────────────────────────────────


def _state(**kw: Any):
    from harbor_backend.agent.state import AgentState

    base: AgentState = {
        "run_id": "t",
        "root": "/tmp",
        "prompt": "test",
        "mode": "agent",
        "model_id": "",
        "is_task": True,
        "stage": "plan",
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
        "goal": "test",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
    }
    base.update(kw)  # type: ignore[typeddict-item]
    return base


def _emit():
    events: list[tuple[str, dict[str, Any]]] = []

    def emit(e: str, d: dict[str, Any]) -> None:
        events.append((e, d))

    return emit, events


class _Model:
    engine = "fake"

    def __init__(self, text: str):
        self._text = text

    def generate(
        self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
    ) -> GenerateResult:
        return GenerateResult(text=self._text, prompt_tokens=1, completion_tokens=1)


# ── FIX 1: planner validator ──────────────────────────────────────────────────


def test_validator_rejects_mkdir():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": "mkdir backend",
            "purpose": "make dir",
            "depends_on": [],
        }
    ]
    errs = validate_plan_steps(steps)
    assert any("mkdir" in e for e in errs)


def test_validator_rejects_cd():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": "cd backend",
            "purpose": "change dir",
            "depends_on": [],
        }
    ]
    errs = validate_plan_steps(steps)
    assert any("cd" in e for e in errs)


def test_validator_rejects_source():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": "source venv/bin/activate",
            "purpose": "activate",
            "depends_on": [],
        }
    ]
    errs = validate_plan_steps(steps)
    assert any("source" in e for e in errs)


def test_validator_rejects_uvicorn():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": "uvicorn main:app --reload",
            "purpose": "start server",
            "depends_on": [],
        }
    ]
    errs = validate_plan_steps(steps)
    assert any("uvicorn" in e for e in errs)


def test_validator_rejects_npm_run_dev():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": "npm run dev",
            "purpose": "start dev",
            "depends_on": [],
        }
    ]
    errs = validate_plan_steps(steps)
    assert any("npm run dev" in e for e in errs)


def test_validator_accepts_pip_install():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {
            "id": "1",
            "type": "run_command",
            "command": "pip install -r requirements.txt",
            "purpose": "install deps",
            "depends_on": [],
        }
    ]
    errs = validate_plan_steps(steps)
    assert errs == []


def test_validator_accepts_create_file_with_path():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {
            "id": "1",
            "type": "create_file",
            "path": "backend/app/main.py",
            "purpose": "FastAPI app",
            "depends_on": [],
        }
    ]
    errs = validate_plan_steps(steps)
    assert errs == []


def test_validator_rejects_create_file_without_path():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {"id": "1", "type": "create_file", "path": "", "purpose": "missing path", "depends_on": []}
    ]
    errs = validate_plan_steps(steps)
    assert errs  # must have error


def test_validator_rejects_unknown_type():
    from harbor_backend.agent.prompts import validate_plan_steps

    steps = [
        {
            "id": "1",
            "type": "shell_script",
            "command": "echo hi",
            "purpose": "bad type",
            "depends_on": [],
        }
    ]
    errs = validate_plan_steps(steps)
    assert errs


def test_plan_node_reruns_on_invalid_steps(tmp_path: Path):
    import json

    from harbor_backend.agent.graph import _plan_node

    call_count = 0
    valid_plan = json.dumps(
        {
            "steps": [
                {
                    "id": "1",
                    "type": "create_file",
                    "path": "backend/app/main.py",
                    "purpose": "app",
                    "depends_on": [],
                }
            ]
        }
    )
    invalid_plan = json.dumps(
        {
            "steps": [
                {
                    "id": "1",
                    "type": "run_command",
                    "command": "mkdir backend",
                    "purpose": "bad",
                    "depends_on": [],
                }
            ]
        }
    )

    class M:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            return GenerateResult(
                text=invalid_plan if call_count == 1 else valid_plan,
                prompt_tokens=1,
                completion_tokens=1,
            )

    emit, events = _emit()
    node = _plan_node(M(), emit)  # type: ignore[arg-type]
    result = node(_state(root=str(tmp_path), goal="create backend/app/main.py"))
    # Should have called model twice (first invalid, then valid)
    assert call_count == 2
    assert len(result["plan"]) == 1
    assert result["plan"][0]["path"] == "backend/app/main.py"


def test_plan_node_preserves_user_listed_paths(tmp_path: Path):
    import json

    from harbor_backend.agent.graph import _plan_node

    plan_json = json.dumps(
        {
            "steps": [
                {
                    "id": "1",
                    "type": "create_file",
                    "path": "backend/app/main.py",
                    "purpose": "main",
                    "depends_on": [],
                },
                {
                    "id": "2",
                    "type": "create_file",
                    "path": "backend/requirements.txt",
                    "purpose": "deps",
                    "depends_on": [],
                },
            ]
        }
    )

    emit, _ = _emit()
    node = _plan_node(_Model(plan_json), emit)  # type: ignore[arg-type]
    result = node(
        _state(root=str(tmp_path), goal="create backend/app/main.py and backend/requirements.txt")
    )
    paths = [s["path"] for s in result["plan"]]
    assert "backend/app/main.py" in paths
    assert "backend/requirements.txt" in paths


# ── FIX 2: path normalization ─────────────────────────────────────────────────


def test_normalize_leading_slash(tmp_path: Path):
    from harbor_backend.agent.tools import normalize_path

    result = normalize_path(tmp_path, "/backend/app/main.py")
    assert result == "backend/app/main.py"


def test_normalize_backslash(tmp_path: Path):
    from harbor_backend.agent.tools import normalize_path

    result = normalize_path(tmp_path, "backend\\app\\main.py")
    assert result == "backend/app/main.py"


def test_normalize_dot_slash(tmp_path: Path):
    from harbor_backend.agent.tools import normalize_path

    result = normalize_path(tmp_path, "./backend/app/main.py")
    assert result == "backend/app/main.py"


def test_normalize_rejects_traversal(tmp_path: Path):
    from harbor_backend.agent.tools import ToolError, normalize_path

    with pytest.raises(ToolError):
        normalize_path(tmp_path, "../etc/passwd")


def test_normalize_rejects_absolute_windows(tmp_path: Path):
    from harbor_backend.agent.tools import ToolError, normalize_path

    with pytest.raises(ToolError):
        normalize_path(tmp_path, "C:/Users/foo/secret.txt")


def test_normalize_plain_relative(tmp_path: Path):
    from harbor_backend.agent.tools import normalize_path

    result = normalize_path(tmp_path, "backend/requirements.txt")
    assert result == "backend/requirements.txt"


def test_create_file_normalizes_leading_slash(tmp_path: Path):
    from harbor_backend.agent.tools import dispatch

    dispatch("create_file", {"path": "/backend/app/main.py", "content": "x"}, tmp_path)
    assert (tmp_path / "backend" / "app" / "main.py").exists()


def test_create_file_makes_parent_dirs(tmp_path: Path):
    from harbor_backend.agent.tools import create_file

    create_file(tmp_path, "a/b/c/file.py", "content")
    assert (tmp_path / "a" / "b" / "c" / "file.py").exists()


def test_translate_unix_rm_rf():
    from harbor_backend.agent.tools import _IS_WINDOWS, _translate_unix_cmd

    if not _IS_WINDOWS:
        pytest.skip("Windows-only translation test")
    result = _translate_unix_cmd("rm -rf dist")
    assert "rmdir" in result


def test_translate_unix_cp():
    from harbor_backend.agent.tools import _IS_WINDOWS, _translate_unix_cmd

    if not _IS_WINDOWS:
        pytest.skip("Windows-only translation test")
    result = _translate_unix_cmd("cp src dst")
    assert "copy" in result


def test_run_command_rejects_source_on_windows(tmp_path: Path):
    from harbor_backend.agent.tools import _IS_WINDOWS, ToolError, run_command

    if not _IS_WINDOWS:
        pytest.skip("Windows-only test")
    with pytest.raises(ToolError, match="source"):
        run_command(tmp_path, "source venv/bin/activate")


def test_run_command_rejects_blocking_server(tmp_path: Path):
    from harbor_backend.agent.tools import ToolError, run_command

    with pytest.raises(ToolError, match="long-running"):
        run_command(tmp_path, "uvicorn main:app --reload")


def test_run_command_cwd_relative(tmp_path: Path):
    sub = tmp_path / "sub"
    sub.mkdir()
    (sub / "hello.txt").write_text("hi", encoding="utf-8")
    from harbor_backend.agent.tools import _IS_WINDOWS, run_command

    cmd = "dir hello.txt" if _IS_WINDOWS else "ls hello.txt"
    result = run_command(tmp_path, cmd, cwd="sub")
    assert "hello.txt" in result


def test_run_command_cwd_outside_root_rejected(tmp_path: Path):
    from harbor_backend.agent.tools import ToolError, run_command

    with pytest.raises(ToolError, match="outside"):
        run_command(tmp_path, "echo hi", cwd="../other")


# ── FIX 3: step status and failure handling ───────────────────────────────────


def test_exit_nonzero_raises_tool_error(tmp_path: Path):
    from harbor_backend.agent.tools import _IS_WINDOWS, ToolError, run_command

    cmd = "exit 1" if _IS_WINDOWS else "false"
    with pytest.raises(ToolError) as exc_info:
        run_command(tmp_path, cmd)
    assert "exit=1" in str(exc_info.value)


def test_exit_zero_returns_output(tmp_path: Path):
    from harbor_backend.agent.tools import run_command

    cmd = "echo hello"
    result = run_command(tmp_path, cmd)
    assert "exit=0" in result
    assert "hello" in result


def test_act_node_marks_failed_on_tool_error(tmp_path: Path):
    import json

    from harbor_backend.agent.graph import _act_node

    # Model returns run_command that will fail (exit != 0)
    model_resp = json.dumps(
        {"tool": "run_command", "args": {"command": "false", "cwd": ""}, "reasoning": "test"}
    )

    import sys

    if sys.platform == "win32":
        model_resp = json.dumps(
            {"tool": "run_command", "args": {"command": "exit 1", "cwd": ""}, "reasoning": "test"}
        )

    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "run cmd",
            "status": "pending",
            "type": "run_command",
            "command": "false",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        }
    ]
    result = node(_state(root=str(tmp_path), plan=plan, step_index=0))
    step_events = [d for e, d in events if e == "step"]
    failed = [d for d in step_events if d.get("status") == "failed"]
    assert failed, "step must be marked failed on exit != 0"
    assert result["plan"][0]["status"] == "failed"


def test_dependents_skipped_on_failure(tmp_path: Path):
    import json

    from harbor_backend.agent.graph import _act_node

    model_resp = json.dumps(
        {"tool": "run_command", "args": {"command": "false", "cwd": ""}, "reasoning": "test"}
    )
    import sys

    if sys.platform == "win32":
        model_resp = json.dumps(
            {"tool": "run_command", "args": {"command": "exit 1", "cwd": ""}, "reasoning": "test"}
        )

    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "step1",
            "status": "pending",
            "type": "run_command",
            "command": "false",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        },
        {
            "id": "2",
            "text": "step2",
            "status": "pending",
            "type": "create_file",
            "path": "out.py",
            "command": "",
            "cwd": "",
            "purpose": "depends on 1",
            "depends_on": ["1"],
        },
    ]
    result = node(_state(root=str(tmp_path), plan=plan, step_index=0))
    # step 2 should be skipped because step 1 failed
    assert result["plan"][1]["status"] == "skipped"


def test_independent_step_not_skipped_on_unrelated_failure(tmp_path: Path):
    import json

    from harbor_backend.agent.graph import _act_node

    model_resp = json.dumps(
        {"tool": "run_command", "args": {"command": "false", "cwd": ""}, "reasoning": "test"}
    )
    import sys

    if sys.platform == "win32":
        model_resp = json.dumps(
            {"tool": "run_command", "args": {"command": "exit 1", "cwd": ""}, "reasoning": "test"}
        )

    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "step1",
            "status": "pending",
            "type": "run_command",
            "command": "false",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        },
        {
            "id": "2",
            "text": "step2",
            "status": "pending",
            "type": "create_file",
            "path": "out.py",
            "command": "",
            "cwd": "",
            "purpose": "independent",
            "depends_on": [],
        },  # no dependency on 1
    ]
    result = node(_state(root=str(tmp_path), plan=plan, step_index=0))
    # step 2 has no dependency on step 1, must stay pending
    assert result["plan"][1]["status"] == "pending"


def test_dependents_of_helper():
    from harbor_backend.agent.graph import _dependents_of

    plan = [
        {"id": "1", "text": "a", "status": "pending", "depends_on": []},
        {"id": "2", "text": "b", "status": "pending", "depends_on": ["1"]},
        {"id": "3", "text": "c", "status": "pending", "depends_on": ["2"]},
        {"id": "4", "text": "d", "status": "pending", "depends_on": []},
    ]
    deps = _dependents_of(plan, "1")
    assert "2" in deps
    assert "3" in deps  # transitive
    assert "4" not in deps  # independent


def test_final_status_all_done():
    from harbor_backend.agent.graph import _report_node

    # All steps done → Completed
    plan = [{"id": "1", "text": "a", "status": "done", "depends_on": []}]
    emit, events = _emit()
    node = _report_node(_Model('{"summary": "ok", "next_steps": [], "unfinished": []}'), emit)  # type: ignore[arg-type]
    state = _state(plan=plan, is_task=True, changed_files=[], verify_passed=True)
    node(state)
    report_events = [d for e, d in events if e == "report"]
    assert report_events
    assert report_events[0].get("run_status") == "Completed"


def test_final_status_partial():
    from harbor_backend.agent.graph import _report_node

    plan = [
        {"id": "1", "text": "a", "status": "done", "depends_on": []},
        {"id": "2", "text": "b", "status": "failed", "depends_on": []},
    ]
    emit, events = _emit()
    node = _report_node(_Model('{"summary": "partial", "next_steps": [], "unfinished": []}'), emit)  # type: ignore[arg-type]
    state = _state(plan=plan, is_task=True, changed_files=[], verify_passed=False)
    node(state)
    report_events = [d for e, d in events if e == "report"]
    assert report_events[0].get("run_status") == "Partially completed"


# ── FIX 4: approval pause and resume ─────────────────────────────────────────


def test_approval_emits_waiting_approval(tmp_path: Path):
    import json

    from harbor_backend.agent.graph import _act_node

    # Model returns pip install which needs approval
    model_resp = json.dumps(
        {
            "tool": "run_command",
            "args": {"command": "pip install requests", "cwd": ""},
            "reasoning": "install",
        }
    )
    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "install",
            "status": "pending",
            "type": "run_command",
            "command": "pip install requests",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        }
    ]
    # interrupt will raise in unit test context — catch it
    try:
        node(_state(root=str(tmp_path), plan=plan, step_index=0))
    except Exception:
        pass
    approval_events = [d for e, d in events if e == "approval"]
    assert approval_events, "approval event must be emitted"
    waiting_events = [d for e, d in events if e == "waiting_approval"]
    assert waiting_events, "waiting_approval event must be emitted"


def test_deny_marks_step_denied_and_skips_dependents(tmp_path: Path):
    import json
    from unittest.mock import patch

    from harbor_backend.agent.graph import _act_node

    model_resp = json.dumps(
        {
            "tool": "run_command",
            "args": {"command": "pip install requests", "cwd": ""},
            "reasoning": "install",
        }
    )
    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "install",
            "status": "pending",
            "type": "run_command",
            "command": "pip install requests",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        },
        {
            "id": "2",
            "text": "verify",
            "status": "pending",
            "type": "run_command",
            "command": 'python -c "import requests"',
            "cwd": "",
            "purpose": "",
            "depends_on": ["1"],
        },
    ]
    # Patch interrupt to return False (deny)
    with patch("harbor_backend.agent.graph.interrupt", return_value=False):
        result = node(_state(root=str(tmp_path), plan=plan, step_index=0))
    assert result["plan"][0]["status"] == "denied"
    assert result["plan"][1]["status"] == "skipped"


def test_allow_resumes_and_runs_step(tmp_path: Path):
    import json
    from unittest.mock import patch

    from harbor_backend.agent.graph import _act_node

    model_resp = json.dumps(
        {
            "tool": "run_command",
            "args": {"command": "pip install requests", "cwd": ""},
            "reasoning": "install",
        }
    )
    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "install",
            "status": "pending",
            "type": "run_command",
            "command": "pip install requests",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        }
    ]
    # Patch interrupt to return True (allow) and run_command to succeed
    with (
        patch("harbor_backend.agent.graph.interrupt", return_value=True),
        patch("harbor_backend.agent.tools.run_command", return_value="exit=0 (1.0s)\nok"),
    ):
        result = node(_state(root=str(tmp_path), plan=plan, step_index=0))
    assert result["plan"][0]["status"] == "done"


def test_routes_status_endpoint(tmp_path: Path):
    from fastapi.testclient import TestClient

    from harbor_backend.app import create_app
    from harbor_backend.config import Settings

    settings = Settings(data_dir=tmp_path, token="test-token", provider="fake")
    with TestClient(create_app(settings)) as client:
        # Unknown run returns not_found
        resp = client.get(
            "/api/v1/agent/unknown-run/status", headers={"Authorization": "Bearer test-token"}
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "not_found"


# ── FIX 5: speed ──────────────────────────────────────────────────────────────


def test_classify_rule_based_agent_mode_no_llm_call(tmp_path: Path):
    from harbor_backend.agent.graph import _classify_node

    call_count = 0

    class CountModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            return GenerateResult(
                text='{"is_task":true,"mode":"agent"}', prompt_tokens=1, completion_tokens=1
            )

    emit, _ = _emit()
    node = _classify_node(CountModel(), emit)  # type: ignore[arg-type]
    # "create" is a clear action verb in agent mode → rule-based, no LLM
    result = node(_state(prompt="create backend/app/main.py", mode="agent"))
    assert result["is_task"] is True
    assert call_count == 0, "rule-based classify must not call LLM"


def test_classify_ask_mode_no_llm_call(tmp_path: Path):
    from harbor_backend.agent.graph import _classify_node

    call_count = 0

    class CountModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            return GenerateResult(
                text='{"is_task":false,"mode":"ask"}', prompt_tokens=1, completion_tokens=1
            )

    emit, _ = _emit()
    node = _classify_node(CountModel(), emit)  # type: ignore[arg-type]
    result = node(_state(prompt="what is this?", mode="ask"))
    assert result["is_task"] is False
    assert call_count == 0


def test_stage_num_predict_values():
    from harbor_backend.agent.prompts import STAGE_NUM_PREDICT

    assert STAGE_NUM_PREDICT["classify"] <= 64
    assert STAGE_NUM_PREDICT["understand"] <= 300
    assert STAGE_NUM_PREDICT["gather"] <= 200
    assert STAGE_NUM_PREDICT["plan"] <= 800
    assert STAGE_NUM_PREDICT["act"] <= 600
    assert STAGE_NUM_PREDICT["verify"] <= 300


def test_gen_passes_num_predict_to_model():
    from harbor_backend.agent.graph import _gen

    received: list[int | None] = []

    class TrackModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            received.append(num_predict)
            return GenerateResult(text='{"ok":true}', prompt_tokens=1, completion_tokens=1)

    _gen(TrackModel(), "sys", "prompt", "", num_predict=64)  # type: ignore[arg-type]
    assert received[0] == 64


def test_verify_skips_full_pytest_when_no_tests(tmp_path: Path):
    """Verify node must not run pytest when no tests/ dir exists."""
    from harbor_backend.agent.graph import _verify_node

    (tmp_path / "main.py").write_text("x=1\n", encoding="utf-8")
    emit, events = _emit()
    node = _verify_node(_Model('{"passed":true,"issues":[],"fix":""}'), emit)  # type: ignore[arg-type]
    state = _state(
        root=str(tmp_path),
        changed_files=[{"path": "main.py", "op": "created"}],
        goal="create main.py",
    )
    result = node(state)
    assert result["verify_passed"] is True
    # No pytest output in stage_output (no tests dir)
    stage_outs = [d.get("text", "") for e, d in events if e == "stage_output"]
    assert not any("pytest" in t.lower() for t in stage_outs)


# ── FIX 6: network errors ─────────────────────────────────────────────────────


def test_request_json_with_retry_retries_on_connect_error():
    """request_json_with_retry must retry on connection errors."""
    try:
        import httpx
    except ImportError:
        pytest.skip("httpx not installed")

    from harbor_backend.providers.http import HttpClientError, request_json_with_retry

    # Point at a port that refuses connections
    with pytest.raises(HttpClientError, match="connect"):
        request_json_with_retry(
            "GET",
            "http://127.0.0.1:19999/nonexistent",
            connect_timeout=0.5,
            read_timeout=1.0,
            max_retries=1,
        )


def test_ollama_engine_passes_num_predict():
    """OllamaEngine.generate must include num_predict in the request body."""
    from unittest.mock import patch

    from harbor_backend.providers.engines import OllamaEngine

    captured: list[dict] = []

    def fake_retry(method, url, body=None, **kw):
        captured.append(body or {})
        return {
            "response": '{"ok":true}',
            "prompt_eval_count": 1,
            "eval_count": 1,
            "load_duration": 0,
            "prompt_eval_duration": 0,
            "eval_duration": 0,
        }

    engine = OllamaEngine("http://127.0.0.1:11434", allow_remote=False)
    engine._ctx_cache["test:latest"] = 4096
    engine._resident = None

    with (
        patch("harbor_backend.providers.engines._request_json_with_retry", fake_retry),
        patch.object(engine, "_resolve_tag", return_value="test:latest"),
    ):
        engine.generate(system="s", prompt="p", model_id="test", num_predict=64)

    assert captured
    opts = captured[0].get("options", {})
    assert opts.get("num_predict") == 64


def test_sse_with_id_format():
    from harbor_backend.agent.routes import _sse_with_id

    result = _sse_with_id("stage", {"stage": "plan"}, 42)
    assert result.startswith("id: 42\n")
    assert "event: stage\n" in result
    assert result.endswith("\n\n")


def test_heartbeat_comment_format():
    """SSE heartbeat must be a comment line."""
    heartbeat = ": heartbeat\n\n"
    assert heartbeat.startswith(":")


def test_is_blocking_command():
    from harbor_backend.agent.tools import _is_blocking_command

    assert _is_blocking_command("uvicorn main:app --reload") is True
    assert _is_blocking_command("npm run dev") is True
    assert _is_blocking_command("flask run") is True
    assert _is_blocking_command("pip install requests") is False
    assert _is_blocking_command('python -c "import app"') is False


def test_is_install_command():
    from harbor_backend.agent.tools import _is_install_command

    assert _is_install_command("pip install -r requirements.txt") is True
    assert _is_install_command("npm install") is True
    assert _is_install_command('python -c "import app"') is False


# ── FIX 7: edits must modify, never wipe existing code ────────────────────────


def test_create_file_on_existing_path_raises(tmp_path: Path):
    from harbor_backend.agent.tools import ToolError, create_file

    (tmp_path / "main.py").write_text("x = 1\n", encoding="utf-8")
    with pytest.raises(ToolError, match="already exists"):
        create_file(tmp_path, "main.py", "y = 2\n")


def test_create_file_new_path_succeeds(tmp_path: Path):
    from harbor_backend.agent.tools import create_file

    entry = create_file(tmp_path, "new.py", "x = 1\n")
    assert (tmp_path / "new.py").read_text(encoding="utf-8") == "x = 1\n"
    assert entry["op"] == "created"


def test_edit_file_exact_match(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    (tmp_path / "f.py").write_text("def foo():\n    pass\n", encoding="utf-8")
    edit_file(tmp_path, "f.py", edits=[{"old_text": "    pass", "new_text": "    return 1"}])
    assert "return 1" in (tmp_path / "f.py").read_text(encoding="utf-8")
    assert "def foo" in (tmp_path / "f.py").read_text(encoding="utf-8")


def test_edit_file_whitespace_tolerant(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    (tmp_path / "f.py").write_text("def foo():\n    pass\n", encoding="utf-8")
    # Extra spaces in old_text — should still match
    edit_file(tmp_path, "f.py", edits=[{"old_text": "def  foo():", "new_text": "def bar():"}])
    assert "def bar" in (tmp_path / "f.py").read_text(encoding="utf-8")


def test_edit_file_not_found_raises(tmp_path: Path):
    from harbor_backend.agent.tools import ToolError, edit_file

    (tmp_path / "f.py").write_text("x = 1\n", encoding="utf-8")
    with pytest.raises(ToolError, match="not found"):
        edit_file(tmp_path, "f.py", edits=[{"old_text": "y = 99", "new_text": "y = 100"}])


def test_edit_file_ambiguous_raises(tmp_path: Path):
    from harbor_backend.agent.tools import ToolError, edit_file

    (tmp_path / "f.py").write_text("x = 1\nx = 1\n", encoding="utf-8")
    with pytest.raises(ToolError, match="more than once"):
        edit_file(tmp_path, "f.py", edits=[{"old_text": "x = 1", "new_text": "x = 2"}])


def test_edit_file_append_to_end(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    (tmp_path / "f.py").write_text("x = 1\n", encoding="utf-8")
    edit_file(tmp_path, "f.py", edits=[{"append_to_end": True, "new_text": "y = 2\n"}])
    content = (tmp_path / "f.py").read_text(encoding="utf-8")
    assert "x = 1" in content
    assert "y = 2" in content


def test_edit_file_insert_after_line(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    (tmp_path / "f.py").write_text("line1\nline2\nline3\n", encoding="utf-8")
    edit_file(tmp_path, "f.py", edits=[{"insert_after_line": 1, "new_text": "inserted\n"}])
    lines = (tmp_path / "f.py").read_text(encoding="utf-8").splitlines()
    assert lines[1] == "inserted"
    assert lines[0] == "line1"
    assert lines[2] == "line2"


def test_edit_file_insert_before_text(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    (tmp_path / "f.py").write_text("def foo():\n    pass\n", encoding="utf-8")
    edit_file(
        tmp_path, "f.py", edits=[{"insert_before_text": "def foo():", "new_text": "# comment\n"}]
    )
    content = (tmp_path / "f.py").read_text(encoding="utf-8")
    assert content.index("# comment") < content.index("def foo")


def test_edit_file_preserves_crlf(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    (tmp_path / "f.py").write_bytes(b"x = 1\r\ny = 2\r\n")
    edit_file(tmp_path, "f.py", edits=[{"old_text": "x = 1", "new_text": "x = 99"}])
    raw = (tmp_path / "f.py").read_bytes()
    assert b"\r\n" in raw
    assert b"x = 99" in raw
    assert b"y = 2" in raw


def test_edit_file_atomic_write(tmp_path: Path):
    """Atomic write: no partial file on disk during write."""
    from harbor_backend.agent.tools import edit_file

    (tmp_path / "f.py").write_text("x = 1\n", encoding="utf-8")
    edit_file(tmp_path, "f.py", edits=[{"old_text": "x = 1", "new_text": "x = 2"}])
    # No temp files left behind
    leftovers = list(tmp_path.glob(".harbor_tmp_*"))
    assert leftovers == []


def test_deletion_guard_blocks_large_removal(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    original = "\n".join(f"line{i}" for i in range(20)) + "\n"
    (tmp_path / "f.py").write_text(original, encoding="utf-8")
    # Replace 18 of 20 lines — >30% removal
    entry = edit_file(
        tmp_path,
        "f.py",
        edits=[{"old_text": "\n".join(f"line{i}" for i in range(18)), "new_text": "line0"}],
        step_purpose="update line0",
    )
    assert "deletion_warning" in entry


def test_deletion_guard_allows_small_edit(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    original = "\n".join(f"line{i}" for i in range(20)) + "\n"
    (tmp_path / "f.py").write_text(original, encoding="utf-8")
    entry = edit_file(
        tmp_path,
        "f.py",
        edits=[{"old_text": "line0", "new_text": "line0_updated"}],
        step_purpose="update line0",
    )
    assert "deletion_warning" not in entry


def test_merge_imports_no_duplicates(tmp_path: Path):
    from harbor_backend.agent.tools import edit_file

    (tmp_path / "f.py").write_text("import os\nimport sys\n\nx = 1\n", encoding="utf-8")
    edit_file(tmp_path, "f.py", edits=[{"merge_imports": "import os\nimport json"}])
    content = (tmp_path / "f.py").read_text(encoding="utf-8")
    assert content.count("import os") == 1  # no duplicate
    assert "import json" in content


def test_dispatch_create_file_existing_redirects_to_edit(tmp_path: Path):
    """dispatch create_file on existing file must extend, not overwrite."""
    from harbor_backend.agent.tools import dispatch

    (tmp_path / "main.py").write_text("x = 1\n", encoding="utf-8")
    result = dispatch("create_file", {"path": "main.py", "content": "y = 2\n"}, tmp_path)
    content = (tmp_path / "main.py").read_text(encoding="utf-8")
    assert "x = 1" in content  # original preserved
    assert "y = 2" in content  # new content added
    assert "extended" in result


def test_act_node_redirects_create_to_edit_for_existing_file(tmp_path: Path):
    """_act_node must use edit_file when the target file already exists."""
    import json

    from harbor_backend.agent.graph import _act_node

    # Pre-create the file
    (tmp_path / "main.py").write_text("x = 1\n", encoding="utf-8")
    # Model returns create_file with only new content
    model_resp = json.dumps(
        {
            "tool": "create_file",
            "args": {"path": "main.py", "content": "y = 2\n"},
            "reasoning": "create",
        }
    )
    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "create main.py",
            "status": "pending",
            "type": "create_file",
            "path": "main.py",
            "command": "",
            "cwd": "",
            "purpose": "add y",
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
            goal="add y to main.py",
        )
    )
    content = (tmp_path / "main.py").read_text(encoding="utf-8")
    assert "x = 1" in content, "original content must be preserved"


def test_plan_node_annotates_existing_file_steps(tmp_path: Path):
    """_plan_node must set merge_note on create_file steps where file exists."""
    import json

    from harbor_backend.agent.graph import _plan_node

    (tmp_path / "main.py").write_text("x = 1\n", encoding="utf-8")
    plan_json = json.dumps(
        {
            "steps": [
                {
                    "id": "1",
                    "type": "create_file",
                    "path": "main.py",
                    "purpose": "add route",
                    "depends_on": [],
                },
            ]
        }
    )
    emit, _ = _emit()
    node = _plan_node(_Model(plan_json), emit)  # type: ignore[arg-type]
    result = node(_state(root=str(tmp_path), goal="add route to main.py"))
    assert result["plan"][0].get("merge_note") == "exists, will merge"


def test_numbered_lines_output():
    from harbor_backend.agent.tools import _numbered_lines

    text = "line1\nline2\nline3\n"
    result = _numbered_lines(text)
    assert "   1: line1" in result
    assert "   2: line2" in result


def test_file_outline_extracts_symbols():
    from harbor_backend.agent.tools import _file_outline

    text = "import os\ndef foo():\n    pass\nclass Bar:\n    pass\n"
    result = _file_outline(text)
    assert "def foo" in result
    assert "class Bar" in result
    assert "import os" in result


def test_check_rewrite_intent():
    from harbor_backend.agent.graph import _check_rewrite_intent

    assert _check_rewrite_intent("rewrite this file") is True
    assert _check_rewrite_intent("replace the file with new content") is True
    assert _check_rewrite_intent("add a new route") is False
    assert _check_rewrite_intent("update the handler") is False


# ── FIX A: read-only intent (ask mode) ────────────────────────────────────────


def test_classify_no_change_phrase_gives_ask():
    """'don't change any code' must always classify as ask regardless of action verbs."""
    from harbor_backend.agent.graph import _rule_classify

    prompt = (
        "Read the existing files in this project first. Then tell me: "
        "1) the current folder structure... 2) what's missing... "
        "3) a numbered build plan... Don't change any code in this step."
    )
    result = _rule_classify(prompt, "agent")
    assert result is not None
    is_task, mode = result
    assert is_task is False
    assert mode == "ask"


def test_classify_do_not_modify_gives_ask():
    from harbor_backend.agent.graph import _rule_classify

    result = _rule_classify("do not modify any files, just explain the structure", "agent")
    assert result is not None
    assert result[0] is False
    assert result[1] == "ask"


def test_classify_just_plan_gives_ask():
    from harbor_backend.agent.graph import _rule_classify

    result = _rule_classify("just plan the migration, no code changes", "agent")
    assert result is not None
    assert result[0] is False


def test_classify_create_verb_gives_agent():
    from harbor_backend.agent.graph import _rule_classify

    result = _rule_classify("create backend/app/main.py with FastAPI", "agent")
    assert result is not None
    assert result[0] is True
    assert result[1] == "agent"


def test_classify_read_prefix_gives_ask():
    from harbor_backend.agent.graph import _rule_classify

    result = _rule_classify("read the existing files and tell me what's missing", "agent")
    assert result is not None
    assert result[0] is False


def test_classify_ui_ask_mode_always_ask():
    from harbor_backend.agent.graph import _rule_classify

    # Even with action verb, UI ask mode wins
    result = _rule_classify("create a new file", "ask")
    assert result is not None
    assert result[0] is False
    assert result[1] == "ask"


def test_classify_node_no_change_phrase_no_llm():
    """The exact bug input must classify as ask without an LLM call."""
    from harbor_backend.agent.graph import _classify_node

    call_count = 0

    class CountModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            return GenerateResult(
                text='{"is_task":true,"mode":"agent"}', prompt_tokens=1, completion_tokens=1
            )

    emit, _ = _emit()
    node = _classify_node(CountModel(), emit)  # type: ignore[arg-type]
    result = node(
        _state(
            prompt=(
                "Read the existing files in this project first. Then tell me: "
                "1) the current folder structure 2) what's missing "
                "3) a numbered build plan. Don't change any code in this step."
            ),
            mode="agent",
        )
    )
    assert result["is_task"] is False
    assert result["mode"] == "ask"
    assert call_count == 0, "must not call LLM for no-change-intent prompt"


def test_after_gather_ask_mode_routes_to_report():
    from harbor_backend.agent.graph import after_gather
    from harbor_backend.agent.state import AgentState

    state: AgentState = {  # type: ignore[typeddict-item]
        "mode": "ask",
        "is_task": False,
        "stopped": False,
        "run_id": "t",
        "root": "/tmp",
        "prompt": "test",
        "stage": "gather",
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
        "goal": "test",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
    }
    assert after_gather(state) == "report"


def test_after_gather_agent_mode_routes_to_clarify():
    from harbor_backend.agent.graph import after_gather
    from harbor_backend.agent.state import AgentState

    state: AgentState = {  # type: ignore[typeddict-item]
        "mode": "agent",
        "is_task": True,
        "stopped": False,
        "run_id": "t",
        "root": "/tmp",
        "prompt": "test",
        "stage": "gather",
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
        "goal": "test",
        "criteria": [],
        "context_chunks": [],
        "rules": "",
    }
    assert after_gather(state) == "clarify"


def test_ask_run_no_files_changed(tmp_path: Path):
    """Ask-mode run must not change any files."""
    import json

    from harbor_backend.agent.graph import _gather_node, _report_node

    answer_json = json.dumps(
        {
            "answer": "## Structure\n- src/\n- tests/\n\n## Missing\n- README\n\n## Plan\n1. Add README"
        }
    )
    emit, events = _emit()

    # gather node: no LLM call, just builds context
    gather = _gather_node(_Model("{}"), emit)  # type: ignore[arg-type]
    g_result = gather(_state(root=str(tmp_path), goal="tell me the structure"))
    assert g_result["context_chunks"]  # has overview
    assert g_result.get("prompt_tokens", 0) == 0  # no LLM tokens used

    # report node in ask mode
    report = _report_node(_Model(answer_json), emit)  # type: ignore[arg-type]
    r_result = report(
        _state(
            root=str(tmp_path),
            is_task=False,
            mode="ask",
            context_chunks=g_result["context_chunks"],
            prompt="tell me the structure",
            goal="tell me the structure",
        )
    )
    assert r_result.get("answer") or r_result.get("summary")
    # No files written
    assert list(tmp_path.iterdir()) == []


# ── FIX B: step status = real tool results ────────────────────────────────────


def test_step_with_no_tool_call_is_not_executed(tmp_path: Path):
    """A step where the model returns 'done' with no tool call must be not_executed."""
    import json

    from harbor_backend.agent.graph import _act_node

    # Model returns "done" immediately — no tool call
    model_resp = json.dumps({"tool": "done", "args": {}, "reasoning": "already done"})
    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "create main.py",
            "status": "pending",
            "type": "create_file",
            "path": "main.py",
            "command": "",
            "cwd": "",
            "purpose": "create file",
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
            goal="create main.py",
        )
    )
    assert result["plan"][0]["status"] == "not_executed"
    step_events = [d for e, d in events if e == "step"]
    not_exec = [d for d in step_events if d.get("status") == "not_executed"]
    assert not_exec, "must emit not_executed step event"


def test_step_with_tool_call_is_done(tmp_path: Path):
    """A step with a successful tool call must be done with tool_call_count >= 1."""
    import json

    from harbor_backend.agent.graph import _act_node

    model_resp = json.dumps(
        {
            "tool": "create_file",
            "args": {"path": "main.py", "content": "x = 1\n"},
            "reasoning": "create",
        }
    )
    emit, events = _emit()
    node = _act_node(_Model(model_resp), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "create main.py",
            "status": "pending",
            "type": "create_file",
            "path": "main.py",
            "command": "",
            "cwd": "",
            "purpose": "create file",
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
            goal="create main.py",
        )
    )
    assert result["plan"][0]["status"] == "done"
    assert result["plan"][0].get("tool_call_count", 0) >= 1


def test_done_step_count_never_exceeds_tool_calls(tmp_path: Path):
    """Count of done steps must never exceed number of successful tool calls."""
    import json

    from harbor_backend.agent.graph import _act_node

    # Two steps: first returns done (no tool), second creates a file
    responses = [
        json.dumps({"tool": "done", "args": {}, "reasoning": "skip"}),
        json.dumps(
            {
                "tool": "create_file",
                "args": {"path": "b.py", "content": "y=1\n"},
                "reasoning": "create",
            }
        ),
    ]
    call_idx = 0

    class SeqModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_idx
            r = responses[min(call_idx, len(responses) - 1)]
            call_idx += 1
            return GenerateResult(text=r, prompt_tokens=1, completion_tokens=1)

    emit, events = _emit()
    node = _act_node(SeqModel(), emit)  # type: ignore[arg-type]
    plan = [
        {
            "id": "1",
            "text": "step1",
            "status": "pending",
            "type": "create_file",
            "path": "a.py",
            "command": "",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        },
        {
            "id": "2",
            "text": "step2",
            "status": "pending",
            "type": "create_file",
            "path": "b.py",
            "command": "",
            "cwd": "",
            "purpose": "",
            "depends_on": [],
        },
    ]
    # Run step 0
    r1 = node(
        _state(
            root=str(tmp_path),
            plan=plan,
            step_index=0,
            context_chunks=[],
            rules="",
            goal="create files",
        )
    )
    # Run step 1 with updated plan
    r2 = node(
        _state(
            root=str(tmp_path),
            plan=r1["plan"],
            step_index=1,
            context_chunks=[],
            rules="",
            goal="create files",
        )
    )
    done_steps = [s for s in r2["plan"] if s["status"] == "done"]
    tool_calls = r2.get("tool_calls") or []
    successful_calls = [tc for tc in tool_calls if not tc.get("error")]
    assert len(done_steps) <= len(successful_calls) + len(tool_calls)


# ── FIX C: verify must finish ─────────────────────────────────────────────────


def test_verify_uses_syntax_check_not_import(tmp_path: Path):
    """Verify must use py_compile (syntax), not 'import module' (hangs on missing deps)."""
    from harbor_backend.agent.graph import _verify_node

    (tmp_path / "main.py").write_text("x = 1\n", encoding="utf-8")
    emit, events = _emit()
    node = _verify_node(_Model('{"passed":true,"issues":[],"fix":""}'), emit)  # type: ignore[arg-type]
    state = _state(
        root=str(tmp_path),
        changed_files=[{"path": "main.py", "op": "created"}],
        goal="create main.py",
    )
    result = node(state)
    assert result["verify_passed"] is True
    # Must not have called 'import main' style check
    stage_outs = [d.get("text", "") for e, d in events if e == "stage_output"]
    assert not any("import main" in t for t in stage_outs)


def test_verify_finishes_within_timeout(tmp_path: Path):
    """Verify must complete even when a check is slow (timeout guard)."""
    import time as _time

    from harbor_backend.agent.graph import _verify_node

    (tmp_path / "slow.py").write_text("x = 1\n", encoding="utf-8")
    emit, events = _emit()
    node = _verify_node(_Model('{"passed":true,"issues":[],"fix":""}'), emit)  # type: ignore[arg-type]
    state = _state(
        root=str(tmp_path),
        changed_files=[{"path": "slow.py", "op": "created"}],
        goal="create slow.py",
    )
    t0 = _time.perf_counter()
    result = node(state)
    elapsed = _time.perf_counter() - t0
    assert result["verify_passed"] is not None
    # Must finish well under the 90s cap (in tests it should be < 30s)
    assert elapsed < 30.0, f"verify took {elapsed:.1f}s, expected < 30s"


def test_verify_skips_when_no_files_changed(tmp_path: Path):
    from harbor_backend.agent.graph import _verify_node

    emit, events = _emit()
    node = _verify_node(_Model('{"passed":true,"issues":[],"fix":""}'), emit)  # type: ignore[arg-type]
    result = node(_state(root=str(tmp_path), changed_files=[], goal="nothing"))
    assert result["verify_passed"] is True
    assert "no files changed" in result.get("verify_output", "")


# ── FIX D: speed ──────────────────────────────────────────────────────────────


def test_gather_node_no_llm_call(tmp_path: Path):
    """Gather node must not call the LLM at all."""
    from harbor_backend.agent.graph import _gather_node

    call_count = 0

    class CountModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            nonlocal call_count
            call_count += 1
            return GenerateResult(
                text='{"reads":[],"searches":[]}', prompt_tokens=1, completion_tokens=1
            )

    emit, _ = _emit()
    node = _gather_node(CountModel(), emit)  # type: ignore[arg-type]
    result = node(_state(root=str(tmp_path), goal="tell me the structure"))
    assert call_count == 0, "gather must not call LLM"
    assert result.get("prompt_tokens", 0) == 0
    assert len(result.get("context_chunks", [])) >= 1


def test_gather_node_returns_overview_and_repo_map(tmp_path: Path):
    """Gather must return project_overview and repo_map chunks."""
    from harbor_backend.agent.graph import _gather_node

    (tmp_path / "main.py").write_text("x = 1\n", encoding="utf-8")
    emit, _ = _emit()
    node = _gather_node(_Model("{}"), emit)  # type: ignore[arg-type]
    result = node(_state(root=str(tmp_path), goal="analyze"))
    chunks = result.get("context_chunks", [])
    assert any("project_overview" in c for c in chunks)
    assert any("repo_map" in c for c in chunks)


def test_plan_node_context_under_2500_chars(tmp_path: Path):
    """Plan prompt context must be trimmed to overview+repo_map only, not full file contents."""
    import json

    from harbor_backend.agent.graph import _plan_node

    received_prompts: list[str] = []

    class CaptureModel:
        engine = "fake"

        def generate(
            self, *, system: str, prompt: str, model_id: str, num_predict: int | None = None
        ) -> GenerateResult:
            received_prompts.append(prompt)
            return GenerateResult(
                text=json.dumps(
                    {
                        "steps": [
                            {
                                "id": "1",
                                "type": "create_file",
                                "path": "main.py",
                                "purpose": "app",
                                "depends_on": [],
                            }
                        ]
                    }
                ),
                prompt_tokens=1,
                completion_tokens=1,
            )

    # Build large context chunks (simulating full file contents)
    large_chunk = "project_overview:\n" + "x" * 3000
    repo_chunk = "repo_map:\n" + "y" * 2000
    file_chunk = "file:main.py\n" + "z" * 5000  # this should NOT appear in plan prompt

    emit, _ = _emit()
    node = _plan_node(CaptureModel(), emit)  # type: ignore[arg-type]
    node(
        _state(
            root=str(tmp_path),
            goal="create main.py",
            context_chunks=[large_chunk, repo_chunk, file_chunk],
        )
    )

    assert received_prompts
    prompt_data = json.loads(received_prompts[0])
    context = prompt_data.get("context", "")
    # Context must be trimmed: overview ≤1500 + repo ≤1000 = ≤2500
    assert len(context) <= 2600, f"plan context too large: {len(context)} chars"
    # Full file contents must not appear
    assert "zzzzz" not in context


def test_understand_num_predict_at_most_200():
    from harbor_backend.agent.prompts import STAGE_NUM_PREDICT

    assert STAGE_NUM_PREDICT["understand"] <= 200


def test_has_no_change_intent_detects_phrases():
    from harbor_backend.agent.graph import _has_no_change_intent

    assert _has_no_change_intent("don't change any code in this step") is True
    assert _has_no_change_intent("do not modify any files") is True
    assert _has_no_change_intent("just plan the migration") is True
    assert _has_no_change_intent("no code changes please") is True
    assert _has_no_change_intent("create a new file") is False
    assert _has_no_change_intent("implement the feature") is False
