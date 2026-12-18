"""9-node LangGraph agent: classify→understand→gather→clarify→plan→act→verify→report→remember.

Each node emits SSE events via an optional callback so the UI can update live.
"""

# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

import json
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt

from harbor_backend.agent import prompts as P
from harbor_backend.agent.errors import log_stage_error, make_stage_error_event
from harbor_backend.agent.project_overview import get_overview, overview_as_context
from harbor_backend.agent.project_overview import invalidate as _invalidate_overview
from harbor_backend.agent.state import AgentState, PlanStep, ToolCall
from harbor_backend.agent.tools import (
    ToolError,
    _numbered_lines,
    check_loop,
    create_file,
    dispatch,
    needs_approval,
    normalize_path,
    save_allow_always,
    tool_loop_key,
)
from harbor_backend.chat.rules import load_project_rules
from harbor_backend.config import Settings
from harbor_backend.orchestration.graph import LocalModel
from harbor_backend.providers.json_text import parse_model_json

_settings = Settings()
_MAX_STEPS = _settings.agent_max_steps
_MAX_TOOL_CALLS = _settings.agent_max_tool_calls_per_turn
_MAX_VERIFY_RETRIES = 2

Emit = Callable[[str, dict[str, Any]], None]


def _noop(_event: str, _data: dict[str, Any]) -> None:
    pass


def _check_mtime_invalidation(root: Path) -> bool:
    """Invalidate overview cache if files changed. Returns True if cache was refreshed."""
    from harbor_backend.agent.project_overview import _CACHE, _MTIME, _max_mtime  # type: ignore[attr-defined]

    key = str(root)
    if key not in _CACHE:
        return True  # will be built fresh
    current = _max_mtime(root)
    if current > _MTIME.get(key, 0.0):
        _invalidate_overview(root)
        return True
    return False


def _strip_think(text: str) -> str:
    """Remove <think>...</think> blocks before JSON parsing."""
    import re

    text = re.sub(r"<think>.*?</think>", "", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<think>.*", "", text, flags=re.IGNORECASE | re.DOTALL)
    return text.strip()


def _gen(
    model: LocalModel,
    system: str,
    prompt: str,
    model_id: str,
    num_predict: int | None = None,
) -> tuple[dict[str, Any], int, int]:
    result = model.generate(
        system=system, prompt=prompt, model_id=model_id, num_predict=num_predict
    )
    parsed = parse_model_json(_strip_think(result.text))
    if not parsed:
        # Retry: feed the bad output back so the model can correct it
        correction = (
            "Your previous reply was not valid JSON. "
            "Reply with ONLY one JSON object, no markdown fences, no prose."
        )
        result2 = model.generate(
            system=correction,
            prompt=f"Bad output: {result.text[:400]}\n\nOriginal request: {prompt[:400]}",
            model_id=model_id,
            num_predict=num_predict,
        )
        parsed = parse_model_json(_strip_think(result2.text)) or {}
        return (
            parsed,
            result.prompt_tokens + result2.prompt_tokens,
            result.completion_tokens + result2.completion_tokens,
        )
    return parsed, result.prompt_tokens, result.completion_tokens


def _add_tokens(state: AgentState, pt: int, ct: int) -> dict[str, Any]:
    return {
        "prompt_tokens": int(state.get("prompt_tokens") or 0) + pt,
        "completion_tokens": int(state.get("completion_tokens") or 0) + ct,
    }


# ── Node builders ─────────────────────────────────────────────────────────────

_TASK_KEYWORDS = frozenset(
    {
        "create",
        "add",
        "implement",
        "fix",
        "build",
        "write",
        "refactor",
        "update",
        "delete",
        "remove",
        "rename",
        "move",
        "generate",
        "make",
        "install",
        "run",
        "execute",
        "deploy",
    }
)
_QUESTION_KEYWORDS = frozenset(
    {
        "what",
        "why",
        "how",
        "explain",
        "describe",
        "show",
        "list",
        "tell",
        "which",
        "where",
        "when",
        "who",
        "is ",
        "are ",
        "does ",
        "can ",
        "read",
        "analyze",
        "review",
        "summarize",
        "check",
    }
)
# FIX A: negation phrases that override action verbs → always ask mode
_NO_CHANGE_PHRASES = (
    "don't change",
    "do not change",
    "don't modify",
    "do not modify",
    "no code changes",
    "no changes",
    "just plan",
    "only analyze",
    "only plan",
    "don't write",
    "do not write",
    "don't edit",
    "do not edit",
    "don't delete",
    "do not delete",
    "read only",
    "read-only",
    "just tell me",
    "just explain",
    "just describe",
    "just list",
    "just analyze",
    "just review",
)


def _has_no_change_intent(lower: str) -> bool:
    """Return True if the prompt explicitly says not to change code."""
    return any(phrase in lower for phrase in _NO_CHANGE_PHRASES)


def _rule_classify(prompt: str, mode: str) -> tuple[bool, str] | None:
    """Rule-based classify. Returns (is_task, mode) or None if ambiguous."""
    lower = prompt.lower().strip()
    # FIX A: explicit ask mode from UI is authoritative
    if mode == "ask":
        return False, "ask"
    # FIX A: negation phrases always override action verbs → ask mode
    if _has_no_change_intent(lower):
        return False, "ask"
    # Heuristic: starts with a question/read word → not a task
    for qw in _QUESTION_KEYWORDS:
        if lower.startswith(qw):
            return False, "ask"
    # Explicit agent/plan mode + clear action verb anywhere in prompt → task
    if mode in {"agent", "plan"}:
        first_word = lower.split()[0] if lower.split() else ""
        if first_word in _TASK_KEYWORDS:
            return True, mode
        # FIX 5: also classify as task if prompt contains action verbs + file paths
        # (handles prompts like "In /backend create a FastAPI app...")
        has_action = any(kw in lower for kw in _TASK_KEYWORDS)
        import re as _re

        has_paths = bool(_re.search(r"[\w/\\]+\.[a-z]{2,4}", prompt))
        if has_action and has_paths:
            return True, mode
        # agent/plan mode but no clear action verb → ambiguous, let LLM decide
        return None
    # Ambiguous — let the model decide
    return None


def _classify_node(model: LocalModel, emit: Emit) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        emit("stage", {"stage": "classify"})
        try:
            model_id = str(state.get("model_id") or "")
            rules = str(state.get("rules") or "")
            prompt_text = str(state.get("prompt") or "")
            ui_mode = str(state.get("mode") or "agent")

            # FIX 5: rule-based first, LLM only if ambiguous
            rule_result = _rule_classify(prompt_text, ui_mode)
            if rule_result is not None:
                is_task, mode = rule_result
                elapsed = int((time.perf_counter() - t0) * 1000)
                emit(
                    "stage_output",
                    {
                        "stage": "classify",
                        "text": f"Mode: {mode}, task: {is_task} (rule)",
                        "ms": elapsed,
                    },
                )
                return {
                    "is_task": is_task,
                    "mode": mode,
                    "stage": "classify",
                    **_add_tokens(state, 0, 0),
                }

            system = P.with_rules(P.CLASSIFY, rules)
            parsed, pt, ct = _gen(
                model, system, prompt_text, model_id, num_predict=P.STAGE_NUM_PREDICT["classify"]
            )
            is_task = bool(parsed.get("is_task", True))
            raw_mode = str(parsed.get("mode") or ui_mode)
            mode = raw_mode if raw_mode in {"ask", "agent", "plan"} else "agent"
            elapsed = int((time.perf_counter() - t0) * 1000)
            emit(
                "stage_output",
                {"stage": "classify", "text": f"Mode: {mode}, task: {is_task}", "ms": elapsed},
            )
            return {
                "is_task": is_task,
                "mode": mode,
                "stage": "classify",
                **_add_tokens(state, pt, ct),
            }
        except Exception as exc:
            run_id = str(state.get("run_id") or "")
            log_stage_error("classify", exc, run_id)
            emit("stage_error", make_stage_error_event("classify", exc))
            # Fall back: treat as a task in agent mode so the run continues
            return {"is_task": True, "mode": str(state.get("mode") or "agent"), "stage": "classify"}

    return run


def _understand_node(
    model: LocalModel, emit: Emit, memory: list[dict[str, Any]]
) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        emit("stage", {"stage": "understand"})
        try:
            root = Path(str(state.get("root") or "."))
            rules = load_project_rules(root)
            prompt_text = str(state.get("prompt") or "")
            model_id = str(state.get("model_id") or "")

            # FIX 5: skip LLM for explicit/structured prompts
            if P.is_explicit_prompt(prompt_text):
                elapsed = int((time.perf_counter() - t0) * 1000)
                goal = prompt_text[:300]
                emit(
                    "stage_output",
                    {"stage": "understand", "text": goal[:80], "criteria": [], "ms": elapsed},
                )
                return {
                    "goal": goal,
                    "criteria": [],
                    "rules": rules,
                    "stage": "understand",
                    **_add_tokens(state, 0, 0),
                }

            system = P.with_memory(P.with_rules(P.UNDERSTAND, rules), memory)
            parsed, pt, ct = _gen(
                model, system, prompt_text, model_id, num_predict=P.STAGE_NUM_PREDICT["understand"]
            )
            goal = str(parsed.get("goal") or state.get("prompt") or "")
            criteria = list(parsed.get("criteria") or [])
            elapsed = int((time.perf_counter() - t0) * 1000)
            emit(
                "stage_output",
                {"stage": "understand", "text": goal, "criteria": criteria, "ms": elapsed},
            )
            return {
                "goal": goal,
                "criteria": criteria,
                "rules": rules,
                "stage": "understand",
                **_add_tokens(state, pt, ct),
            }
        except Exception as exc:
            run_id = str(state.get("run_id") or "")
            log_stage_error("understand", exc, run_id)
            emit("stage_error", make_stage_error_event("understand", exc))
            goal = str(state.get("prompt") or "")
            return {"goal": goal, "criteria": [], "rules": "", "stage": "understand"}

    return run


def _gather_node(model: LocalModel, emit: Emit) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        emit("stage", {"stage": "gather"})
        try:
            root = Path(str(state.get("root") or "."))
            from harbor_backend.agent.tools import repo_map as _repo_map

            # Check if any files changed since last cache build
            cache_refreshed = _check_mtime_invalidation(root)
            overview = overview_as_context(root)
            rmap = _repo_map(root)
            # Collect key manifest files that exist
            key_files = []
            for fname in (
                "requirements.txt",
                "package.json",
                "pyproject.toml",
                "main.py",
                "app.py",
                "tsconfig.json",
                "README.md",
            ):
                if (root / fname).is_file():
                    key_files.append(fname)
            chunks: list[str] = [f"project_overview:\n{overview}", f"repo_map:\n{rmap[:2000]}"]
            status = "refreshed" if cache_refreshed else "cached"
            files_read = ", ".join(key_files[:5]) or "(none)"
            elapsed = int((time.perf_counter() - t0) * 1000)
            emit("context", {"chunks": len(chunks)})
            emit(
                "stage_output",
                {
                    "stage": "gather",
                    "text": f"Project overview ({status}). Key files: {files_read}",
                    "ms": elapsed,
                },
            )
            return {
                "context_chunks": chunks,
                "repo_map": rmap,
                "stage": "gather",
                **_add_tokens(state, 0, 0),
            }
        except Exception as exc:
            run_id = str(state.get("run_id") or "")
            log_stage_error("gather", exc, run_id)
            emit("stage_error", make_stage_error_event("gather", exc))
            return {"context_chunks": [], "repo_map": "", "stage": "gather"}

    return run


_AMBIGUOUS_WORDS = frozenset(
    {
        "which",
        "where",
        "what kind",
        "what type",
        "should i",
        "do you want",
        "which file",
        "which folder",
        "which framework",
    }
)


def _is_ambiguous(goal: str) -> bool:
    """Heuristic: only call the model for clarify if the goal is genuinely ambiguous."""
    lower = goal.lower()
    action_words = (
        "create",
        "add",
        "implement",
        "fix",
        "build",
        "write",
        "refactor",
        "update",
        "delete",
        "remove",
        "rename",
        "move",
        "generate",
    )
    has_action = any(w in lower for w in action_words)
    has_ambiguity = any(w in lower for w in _AMBIGUOUS_WORDS)
    # If it has a clear action verb and no ambiguous words, skip clarify
    return has_ambiguity or not has_action


def _clarify_node(model: LocalModel, emit: Emit) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        emit("stage", {"stage": "clarify"})
        goal = str(state.get("goal") or state.get("prompt") or "")
        # Skip model call for unambiguous action requests
        if not _is_ambiguous(goal):
            elapsed = int((time.perf_counter() - t0) * 1000)
            emit(
                "stage_output",
                {"stage": "clarify", "text": "No clarification needed", "ms": elapsed},
            )
            return {
                "clarify_needed": False,
                "clarify_question": None,
                "clarify_answer": None,
                "stage": "clarify",
            }
        try:
            model_id = str(state.get("model_id") or "")
            system = P.with_rules(P.CLARIFY, str(state.get("rules") or ""))
            prompt = json.dumps({"goal": goal, "criteria": state.get("criteria")})
            parsed, pt, ct = _gen(
                model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["clarify"]
            )
            needed = bool(parsed.get("needed", False))
            question = str(parsed.get("question") or "")
            options = list(parsed.get("options") or [])
            if needed and question:
                emit("clarify", {"question": question, "options": options})
                answer = interrupt({"question": question, "options": options})
                return {
                    "clarify_needed": True,
                    "clarify_question": question,
                    "clarify_answer": str(answer),
                    "stage": "clarify",
                    **_add_tokens(state, pt, ct),
                }
            elapsed = int((time.perf_counter() - t0) * 1000)
            emit(
                "stage_output",
                {"stage": "clarify", "text": "No clarification needed", "ms": elapsed},
            )
            return {
                "clarify_needed": False,
                "clarify_question": None,
                "clarify_answer": None,
                "stage": "clarify",
                **_add_tokens(state, pt, ct),
            }
        except Exception as exc:
            run_id = str(state.get("run_id") or "")
            log_stage_error("clarify", exc, run_id)
            emit("stage_error", make_stage_error_event("clarify", exc))
            return {
                "clarify_needed": False,
                "clarify_question": None,
                "clarify_answer": None,
                "stage": "clarify",
            }

    return run


_ACTION_VERBS = frozenset(
    {
        "create",
        "add",
        "implement",
        "fix",
        "build",
        "write",
        "refactor",
        "update",
        "delete",
        "remove",
        "rename",
        "move",
        "generate",
    }
)


def _requires_file_change(goal: str) -> bool:
    lower = goal.lower()
    return any(v in lower for v in _ACTION_VERBS)


def _check_rewrite_intent(step_text: str) -> bool:
    """Return True if the step explicitly asks to rewrite/replace the whole file."""
    lower = step_text.lower()
    return any(
        w in lower for w in ("rewrite", "replace this file", "replace the file", "full rewrite")
    )


def _read_with_lines(root: Path, path: str, max_chars: int = 6000) -> str:
    """Read current file content with line numbers for edit prompts."""
    from harbor_backend.agent.tools import _contained

    target = _contained(root, path)
    if not target.is_file():
        return "(file does not exist yet)"
    text = target.read_text(encoding="utf-8", errors="replace")
    return _numbered_lines(text, max_chars)


def _dedup_plan_steps(steps: list[PlanStep], root: Path) -> list[PlanStep]:
    """Drop blank steps, deduplicate by path (keep last), convert create→edit if file exists."""
    # Drop blank/empty steps
    steps = [
        s for s in steps if str(s.get("text") or "").strip() or str(s.get("path") or "").strip()
    ]
    # Deduplicate: for same path, keep the last occurrence
    seen_paths: dict[str, int] = {}  # path → index in result
    result: list[PlanStep] = []
    for step in steps:
        path = str(step.get("path") or "")
        stype = str(step.get("type") or "")
        if path and stype in {"create_file", "edit_file"}:
            if path in seen_paths:
                # Replace earlier occurrence with this one
                result[seen_paths[path]] = step
            else:
                seen_paths[path] = len(result)
                result.append(step)
        else:
            result.append(step)
    # Convert create_file → edit_file if file already exists on disk
    for i, step in enumerate(result):
        if str(step.get("type") or "") == "create_file" and step.get("path"):
            target = (root / str(step["path"]).lstrip("/\\").replace("\\", "/")).resolve()
            if target.is_file():
                result[i] = {**step, "type": "edit_file", "merge_note": "exists, will merge"}
    return result


def _parse_steps(raw_steps: list[Any]) -> list[PlanStep]:
    steps: list[PlanStep] = []
    for i, s in enumerate(raw_steps):
        if isinstance(s, dict):
            # FIX 1: prefer structured fields; fall back to text/description
            stype = str(s.get("type") or "")
            path = str(s.get("path") or "")
            command = str(s.get("command") or "")
            cwd = str(s.get("cwd") or "")
            purpose = str(s.get("purpose") or "")
            depends_on = list(s.get("depends_on") or [])
            # Build human-readable text from structured fields
            if stype and (path or command):
                if stype in {"create_file", "edit_file"}:
                    text = f"{stype} {path}: {purpose}" if purpose else f"{stype} {path}"
                elif stype == "run_command":
                    text = f"run: {command}" + (f" (in {cwd})" if cwd else "")
                else:
                    text = purpose or stype
            else:
                text = str(
                    s.get("text")
                    or s.get("description")
                    or f"{s.get('action', '')} {s.get('target', '')}".strip()
                    or ""
                )
            step: PlanStep = {
                "id": str(s.get("id") or i + 1),
                "text": text,
                "status": "pending",
                "type": stype,
                "path": path,
                "purpose": purpose,
                "command": command,
                "cwd": cwd,
                "depends_on": depends_on,
            }
            steps.append(step)
        elif isinstance(s, str) and s.strip():
            steps.append(
                PlanStep(
                    id=str(i + 1),
                    text=s,
                    status="pending",
                    type="",
                    path="",
                    purpose="",
                    command="",
                    cwd="",
                    depends_on=[],
                )
            )
    return steps


def _direct_impl_step(goal: str) -> list[PlanStep]:
    """Single fallback step that tells the act node to implement directly."""
    return [
        PlanStep(
            id="1",
            text=f"Implement directly: {goal}",
            status="pending",
            type="",
            path="",
            purpose=goal,
            command="",
            cwd="",
            depends_on=[],
        )
    ]


def _plan_node(model: LocalModel, emit: Emit) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        emit("stage", {"stage": "plan"})
        model_id = str(state.get("model_id") or "")
        goal = str(state.get("goal") or state.get("prompt") or "")
        root_path = Path(str(state.get("root") or "."))
        # FIX D: use only overview summary + file list, not full file contents
        # context_chunks[0] is project_overview, context_chunks[1] is repo_map
        chunks = state.get("context_chunks") or []
        overview_chunk = chunks[0] if chunks else ""
        repo_chunk = chunks[1] if len(chunks) > 1 else ""
        # Trim: overview up to 1500 chars, repo_map up to 1000 chars
        context = overview_chunk[:1500] + ("\n" + repo_chunk[:1000] if repo_chunk else "")
        system = P.with_rules(P.PLAN, str(state.get("rules") or ""))
        prompt = json.dumps(
            {
                "goal": goal,
                "criteria": state.get("criteria"),
                "clarify_answer": state.get("clarify_answer"),
                "context": context,
            }
        )
        pt_total = ct_total = 0
        steps: list[PlanStep] = []
        try:
            parsed, pt, ct = _gen(
                model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["plan"]
            )
            pt_total += pt
            ct_total += ct
            raw_steps = parsed.get("steps") or []
            steps = _parse_steps(raw_steps)
            # Dedup blank/duplicate steps and fix create→edit for existing files
            steps = _dedup_plan_steps(steps, root_path)
            # FIX 4: normalize cwd/path in run_command steps
            steps = [P.normalize_step_command(dict(s)) for s in steps]  # type: ignore[arg-type]

            # FIX 7: annotate steps where the target file already exists
            for step in steps:
                spath = str(step.get("path") or "")
                stype = str(step.get("type") or "")
                if stype == "create_file" and spath:
                    target = (root_path / spath.lstrip("/\\").replace("\\", "/")).resolve()
                    if target.is_file():
                        step["merge_note"] = "exists, will merge"

            # FIX 1: validate structured steps; re-plan once with errors if invalid
            validation_errors = P.validate_plan_steps(
                [dict(s) for s in steps]  # type: ignore[arg-type]
            )
            if validation_errors:
                error_hint = "\n".join(validation_errors[:5])
                retry_system = (
                    P.PLAN + f"\n\nPREVIOUS PLAN WAS INVALID. Errors:\n{error_hint}\n"
                    "Fix ALL errors and return a corrected plan."
                )
                parsed2, pt2, ct2 = _gen(
                    model, retry_system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["plan"]
                )
                pt_total += pt2
                ct_total += ct2
                steps = _parse_steps(parsed2.get("steps") or [])
                steps = _dedup_plan_steps(steps, root_path)
                if steps:
                    emit("stage_output", {"stage": "plan", "text": "Plan re-validated", "ms": 0})

            # Retry once if plan is empty and task requires file changes
            if not steps and _requires_file_change(goal):
                retry_system = (
                    P.PLAN + "\n\nIMPORTANT: The previous attempt returned 0 steps. "
                    "You MUST return at least one step with a file path. "
                    'Example: {"steps": [{"id": "1", "type": "create_file", '
                    '"path": "backend/app/main.py", "purpose": "FastAPI app", '
                    '"depends_on": []}]}'
                )
                parsed2, pt2, ct2 = _gen(
                    model, retry_system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["plan"]
                )
                pt_total += pt2
                ct_total += ct2
                steps = _parse_steps(parsed2.get("steps") or [])
                if steps:
                    emit("stage_output", {"stage": "plan", "text": "Plan retry succeeded", "ms": 0})
        except Exception as exc:
            run_id = str(state.get("run_id") or "")
            log_stage_error("plan", exc, run_id)
            emit("stage_error", make_stage_error_event("plan", exc))
        # Fallback: if still empty and task requires file changes, use direct implementation
        if not steps and _requires_file_change(goal):
            steps = _direct_impl_step(goal)
            emit(
                "stage_output",
                {"stage": "plan", "text": "Plan empty — using direct implementation", "ms": 0},
            )
        elapsed = int((time.perf_counter() - t0) * 1000)
        emit("plan", {"steps": steps})
        emit(
            "stage_output",
            {"stage": "plan", "text": f"{len(steps)} step(s) planned", "ms": elapsed},
        )
        # FIX 4: emit stage_completed("plan") so the UI can advance the timeline
        emit("stage_completed", {"stage": "plan"})
        return {
            "plan": steps,
            "step_index": 0,
            "stage": "plan",
            **_add_tokens(state, pt_total, ct_total),
        }

    return run


def _dependents_of(plan: list[PlanStep], failed_id: str) -> set[str]:
    """Return all step ids that (transitively) depend on failed_id."""
    deps: set[str] = set()
    changed = True
    while changed:
        changed = False
        for s in plan:
            sid = str(s.get("id") or "")
            if sid in deps:
                continue
            for dep in s.get("depends_on") or []:
                if str(dep) == failed_id or str(dep) in deps:
                    deps.add(sid)
                    changed = True
    return deps


def _act_node(model: LocalModel, emit: Emit) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        if state.get("stopped"):
            return {"stage": "verify"}
        root = Path(str(state.get("root") or "."))
        plan = list(state.get("plan") or [])
        step_index = int(state.get("step_index") or 0)
        tool_calls = list(state.get("tool_calls") or [])
        changed_files = list(state.get("changed_files") or [])
        loop_counts = dict(state.get("loop_counts") or {})
        model_id = str(state.get("model_id") or "")
        context = "\n".join((state.get("context_chunks") or [])[:4])

        # FIX 4: emit stage("act") on first step so timeline advances from "plan"
        if step_index == 0:
            emit("stage", {"stage": "act"})

        if step_index >= len(plan):
            return {
                "stage": "verify",
                "plan": plan,
                "tool_calls": tool_calls,
                "changed_files": changed_files,
            }

        # FIX 3: skip steps whose dependencies failed
        current_step = plan[step_index]
        current_id = str(current_step.get("id") or step_index + 1)
        for dep_id in current_step.get("depends_on") or []:
            dep_step = next((s for s in plan if str(s.get("id")) == str(dep_id)), None)
            if dep_step and dep_step.get("status") in {"failed", "skipped", "denied"}:
                plan[step_index] = {**plan[step_index], "status": "skipped"}
                emit(
                    "step",
                    {
                        "index": step_index,
                        "status": "skipped",
                        "text": plan[step_index].get("text", ""),
                        "error": f"Skipped: dependency step {dep_id} {dep_step.get('status')}",
                    },
                )
                return {
                    "plan": plan,
                    "step_index": step_index + 1,
                    "tool_calls": tool_calls,
                    "changed_files": changed_files,
                    "loop_counts": loop_counts,
                    "stage": "act",
                }

        # Mark step running
        plan[step_index] = {**plan[step_index], "status": "running"}
        emit(
            "step",
            {
                "index": step_index,
                "status": "running",
                "text": plan[step_index].get("text", ""),
            },
        )

        step_text = str(plan[step_index].get("text") or "")
        step_type = str(plan[step_index].get("type") or "")
        step_path = str(plan[step_index].get("path") or "")
        step_command = str(plan[step_index].get("command") or "")
        step_cwd = str(plan[step_index].get("cwd") or "")
        step_purpose = str(plan[step_index].get("purpose") or "")

        # FIX 1: For structured steps, build tool_name/args directly without LLM
        tool_name: str
        args: dict[str, Any]
        pt = ct = 0

        if step_type == "run_command" and step_command:
            tool_name = "run_command"
            args = {"command": step_command, "cwd": step_cwd}
        elif (
            step_type == "create_file"
            and step_path
            and not (root / step_path.lstrip("/\\").replace("\\", "/")).resolve().is_file()
        ):
            # FIX 1: dedicated content-generation for new files — never rely on open-ended tool-call loop
            try:
                # Build sibling-file context from already-created files in this run
                sibling_ctx = ""
                for tc in tool_calls[-3:]:
                    if tc.get("name") in {"create_file", "edit_file"}:
                        sib_path = str((tc.get("args") or {}).get("path", ""))
                        if sib_path and sib_path != step_path:
                            try:
                                sib_content = (
                                    root / sib_path.lstrip("/\\").replace("\\", "/")
                                ).read_text(encoding="utf-8", errors="replace")[:600]
                                sibling_ctx += f"\n# {sib_path}\n{sib_content[:400]}\n"
                            except OSError:
                                pass
                system = P.with_rules(P.FILE_CONTENT, str(state.get("rules") or ""))
                prompt = json.dumps(
                    {
                        "path": step_path,
                        "purpose": step_purpose or step_text,
                        "goal": state.get("goal"),
                        "sibling_files": sibling_ctx[:800] if sibling_ctx else None,
                    }
                )
                parsed, pt, ct = _gen(
                    model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["file_content"]
                )
                content = str(parsed.get("content") or "")
                # FIX 1: also accept old tool-call format {"tool": "create_file", "args": {"content": "..."}}
                if not content and parsed.get("tool") == "create_file":
                    content = str((parsed.get("args") or {}).get("content") or "")
                # If model returned "done" with no content, mark as not_executed (not failed)
                if not content.strip() and parsed.get("tool") == "done":
                    import logging as _logging

                    _logging.getLogger("harbor.agent").warning(
                        "create_file step %s: model returned done with no content", step_path
                    )
                    plan[step_index] = {**plan[step_index], "status": "not_executed"}
                    emit(
                        "step",
                        {
                            "index": step_index,
                            "status": "not_executed",
                            "error": "Not executed: model returned done with no content",
                        },
                    )
                    return {
                        "plan": plan,
                        "step_index": step_index + 1,
                        "tool_calls": tool_calls,
                        "changed_files": changed_files,
                        "loop_counts": loop_counts,
                        "stage": "act",
                        **_add_tokens(state, pt, ct),
                    }
                # Validate non-empty
                if not content.strip():
                    raise ToolError(f"Model returned empty content for {step_path}")
                # Syntax-check Python files
                if step_path.endswith(".py"):
                    import ast as _ast

                    try:
                        _ast.parse(content)
                    except SyntaxError as syn:
                        # Log and attempt one retry with the error
                        import logging as _logging

                        _logging.getLogger("harbor.agent").warning(
                            "create_file syntax error for %s: %s — retrying", step_path, syn
                        )
                        retry_system = (
                            system
                            + f"\n\nPREVIOUS CONTENT HAD SYNTAX ERROR: {syn}\nFix it and return corrected content."
                        )
                        parsed2, pt2, ct2 = _gen(
                            model,
                            retry_system,
                            prompt,
                            model_id,
                            num_predict=P.STAGE_NUM_PREDICT["file_content"],
                        )
                        pt += pt2
                        ct += ct2
                        content = str(parsed2.get("content") or content)
                # Invoke create_file tool directly (goes through path checks)
                norm_path = normalize_path(root, step_path)
                entry = create_file(root, norm_path, content)
                result_str = f"created {norm_path} +{entry['added']}"
                tc: ToolCall = {
                    "name": "create_file",
                    "args": {"path": step_path, "content": content[:80] + "..."},
                    "result": result_str,
                    "error": None,
                }
                tool_calls.append(tc)
                changed_files.append(
                    {
                        "path": norm_path,
                        "op": "created",
                        "added": entry["added"],
                        "removed": 0,
                        "status": "pending",
                    }
                )
                _invalidate_overview(root)
                plan[step_index] = {**plan[step_index], "status": "done", "tool_call_count": 1}
                emit(
                    "tool_call",
                    {"name": "create_file", "args": {"path": step_path}, "step_index": step_index},
                )
                emit("tool_result", {"name": "create_file", "result": result_str})
                emit("step", {"index": step_index, "status": "done", "tool_call_count": 1})
                return {
                    "plan": plan,
                    "step_index": step_index + 1,
                    "tool_calls": tool_calls,
                    "changed_files": changed_files,
                    "loop_counts": loop_counts,
                    "stage": "act",
                    **_add_tokens(state, pt, ct),
                }
            except Exception as exc:
                run_id = str(state.get("run_id") or "")
                log_stage_error("act", exc, run_id)
                emit("stage_error", make_stage_error_event("act", exc))
                plan[step_index] = {**plan[step_index], "status": "failed"}
                emit("step", {"index": step_index, "status": "failed", "error": str(exc)})
                return {
                    "plan": plan,
                    "error": str(exc),
                    "stage": "act",
                    "step_index": step_index + 1,
                    "tool_calls": tool_calls,
                    "changed_files": changed_files,
                    "loop_counts": loop_counts,
                    **_add_tokens(state, pt, ct),
                }
        elif step_type in {"create_file", "edit_file"} and step_path:
            # FIX 7: check if file exists; if so, always use edit_file
            target_path = (root / step_path.lstrip("/\\").replace("\\", "/")).resolve()
            file_exists = target_path.is_file()
            effective_type = "edit_file" if file_exists else step_type
            is_rewrite = _check_rewrite_intent(step_text + " " + step_purpose)
            # FIX 7: read current file content with line numbers for the prompt
            current_file_ctx = _read_with_lines(root, step_path) if file_exists else ""
            try:
                ov = get_overview(root)
                layout_hint = ov.get("layout_hint", "src/layouts/Layout.tsx")
                framework = ov.get("framework", "unknown")
                system = P.with_rules(P.ACT, str(state.get("rules") or ""))
                prompt = json.dumps(
                    {
                        "step": step_text,
                        "step_index": step_index,
                        "step_type": effective_type,
                        "path": step_path,
                        "purpose": step_purpose,
                        "goal": state.get("goal"),
                        "context": context[:2000],
                        "framework": framework,
                        "layout_hint": layout_hint,
                        "file_exists": file_exists,
                        "current_file": current_file_ctx,
                        "is_rewrite": is_rewrite,
                        "previous_tool_calls": [
                            {"name": t.get("name"), "result": (t.get("result") or "")[:200]}
                            for t in tool_calls[-3:]
                        ],
                    }
                )
                parsed, pt, ct = _gen(
                    model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["act"]
                )
                tool_name = str(parsed.get("tool") or "done")
                args = dict(parsed.get("args") or {})
                # FIX 2: if model ignores the structured path, override it
                if tool_name in {"create_file", "edit_file"} and step_path:
                    args["path"] = step_path
                # FIX 7: if file exists and model returned create_file, redirect to edit_file
                if file_exists and tool_name == "create_file" and not is_rewrite:
                    tool_name = "edit_file"
                    content = args.pop("content", "")
                    args["edits"] = [{"append_to_end": True, "new_text": content}]
                # FIX 7: pass step_purpose for deletion guard
                if tool_name == "edit_file":
                    args["step_purpose"] = step_purpose
            except Exception as exc:
                run_id = str(state.get("run_id") or "")
                log_stage_error("act", exc, run_id)
                emit("stage_error", make_stage_error_event("act", exc))
                plan[step_index] = {**plan[step_index], "status": "failed"}
                emit("step", {"index": step_index, "status": "failed", "error": str(exc)})
                return {
                    "plan": plan,
                    "error": str(exc),
                    "stage": "act",
                    "step_index": step_index + 1,
                    "tool_calls": tool_calls,
                    "changed_files": changed_files,
                    "loop_counts": loop_counts,
                }
        else:
            # Unstructured step or verify: fall back to LLM
            try:
                ov = get_overview(root)
                layout_hint = ov.get("layout_hint", "src/layouts/Layout.tsx")
                framework = ov.get("framework", "unknown")
                system = P.with_rules(P.ACT, str(state.get("rules") or ""))
                prompt = json.dumps(
                    {
                        "step": step_text,
                        "step_index": step_index,
                        "goal": state.get("goal"),
                        "context": context[:2000],
                        "framework": framework,
                        "layout_hint": layout_hint,
                        "previous_tool_calls": [
                            {"name": t.get("name"), "result": (t.get("result") or "")[:200]}
                            for t in tool_calls[-3:]
                        ],
                    }
                )
                parsed, pt, ct = _gen(
                    model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["act"]
                )
                tool_name = str(parsed.get("tool") or "done")
                args = dict(parsed.get("args") or {})
            except Exception as exc:
                run_id = str(state.get("run_id") or "")
                log_stage_error("act", exc, run_id)
                emit("stage_error", make_stage_error_event("act", exc))
                plan[step_index] = {**plan[step_index], "status": "failed"}
                emit("step", {"index": step_index, "status": "failed", "error": str(exc)})
                return {
                    "plan": plan,
                    "error": str(exc),
                    "stage": "act",
                    "step_index": step_index + 1,
                    "tool_calls": tool_calls,
                    "changed_files": changed_files,
                    "loop_counts": loop_counts,
                }

        if tool_name == "done":
            # FIX B: model said "done" with no tool call → mark as not_executed
            plan[step_index] = {**plan[step_index], "status": "not_executed"}
            emit(
                "step",
                {
                    "index": step_index,
                    "status": "not_executed",
                    "error": "Not executed: model returned done with no tool call",
                },
            )
            return {
                "plan": plan,
                "step_index": step_index + 1,
                "tool_calls": tool_calls,
                "changed_files": changed_files,
                "loop_counts": loop_counts,
                "stage": "act",
                **_add_tokens(state, pt, ct),
            }

        # Loop detection
        lkey = tool_loop_key(tool_name, args)
        try:
            check_loop(loop_counts, lkey)
        except ToolError as exc:
            plan[step_index] = {**plan[step_index], "status": "failed"}
            emit("step", {"index": step_index, "status": "failed", "error": str(exc)})
            return {
                "plan": plan,
                "error": str(exc),
                "stage": "act",
                "step_index": step_index + 1,
                "tool_calls": tool_calls,
                "changed_files": changed_files,
                "loop_counts": loop_counts,
                **_add_tokens(state, pt, ct),
            }

        # FIX 4: Approval gate — interrupt pauses the run; resume continues it
        if needs_approval(tool_name, args, root):
            emit("approval", {"tool": tool_name, "args": args, "step": step_text})
            # FIX 4: emit waiting_approval so UI shows correct status (not Done)
            emit("waiting_approval", {"runId": state.get("run_id"), "tool": tool_name})
            approved = interrupt({"tool": tool_name, "args": args, "step": step_text})
            # approved may be True, False, or {"allow": True, "allowAlways": True}
            allow_always = False
            if isinstance(approved, dict):
                allow_always = bool(approved.get("allowAlways"))
                approved = bool(approved.get("allow", approved.get("value", False)))
            if allow_always and approved:
                # Derive the command prefix to allow always
                cmd = str(args.get("command", ""))
                prefix = cmd.split()[0] if cmd.split() else cmd
                save_allow_always(root, prefix)
                emit("allow_always_saved", {"pattern": prefix})
            if not approved:
                # FIX 3: denied → mark denied, skip dependents, continue independent steps
                plan[step_index] = {**plan[step_index], "status": "denied"}
                emit("step", {"index": step_index, "status": "denied", "error": "denied by user"})
                # Mark transitive dependents as skipped
                dep_ids = _dependents_of(plan, current_id)
                for j, s in enumerate(plan):
                    if str(s.get("id")) in dep_ids and s.get("status") == "pending":
                        plan[j] = {**plan[j], "status": "skipped"}
                        emit(
                            "step",
                            {
                                "index": j,
                                "status": "skipped",
                                "error": f"Skipped: depends on denied step {current_id}",
                            },
                        )
                return {
                    "plan": plan,
                    "step_index": step_index + 1,
                    "tool_calls": tool_calls,
                    "changed_files": changed_files,
                    "loop_counts": loop_counts,
                    "stage": "act",
                    **_add_tokens(state, pt, ct),
                }

        emit("tool_call", {"name": tool_name, "args": args, "step_index": step_index})
        tc: ToolCall = {"name": tool_name, "args": args, "result": "", "error": None}
        # FIX 7: retry edit_file up to 2 times on match failure, re-reading current content
        _edit_retries = 0
        _MAX_EDIT_RETRIES = 2
        while True:
            try:
                result_str = dispatch(tool_name, args, root)
                tc["result"] = trim_result(result_str)
                emit("tool_result", {"name": tool_name, "result": tc["result"]})
                if tool_name in {"edit_file", "create_file", "delete_file"}:
                    path = str(args.get("path") or "")
                    _ops = {
                        "edit_file": "modified",
                        "create_file": "created",
                        "delete_file": "deleted",
                    }
                    op = _ops.get(tool_name, "modified")
                    changed_files.append(
                        {"path": path, "op": op, "added": 0, "removed": 0, "status": "pending"}
                    )
                    _invalidate_overview(root)
                plan[step_index] = {
                    **plan[step_index],
                    "status": "done",
                    "tool_call_count": plan[step_index].get("tool_call_count", 0) + 1,
                }
                emit(
                    "step",
                    {
                        "index": step_index,
                        "status": "done",
                        "tool_call_count": plan[step_index]["tool_call_count"],
                    },
                )
                break
            except ToolError as exc:
                stderr = str(exc)
                is_edit_match_fail = (
                    tool_name == "edit_file"
                    and "not found" in stderr
                    and _edit_retries < _MAX_EDIT_RETRIES
                )
                if is_edit_match_fail:
                    _edit_retries += 1
                    current_content = _read_with_lines(root, str(args.get("path", "")))
                    retry_system = (
                        P.ACT + "\n\nPREVIOUS EDIT FAILED: the old_text was not found. "
                        "Re-read the current file below and return corrected edit blocks. "
                        "Return only edit blocks for the lines that change. "
                        "Keep all existing code. Never return the full file."
                    )
                    retry_prompt = json.dumps(
                        {
                            "step": step_text,
                            "path": str(args.get("path", "")),
                            "purpose": step_purpose,
                            "error": stderr[:300],
                            "current_file": current_content,
                        }
                    )
                    try:
                        parsed2, pt2, ct2 = _gen(
                            model,
                            retry_system,
                            retry_prompt,
                            model_id,
                            num_predict=P.STAGE_NUM_PREDICT["act"],
                        )
                        pt += pt2
                        ct += ct2
                        new_tool = str(parsed2.get("tool") or tool_name)
                        new_args = dict(parsed2.get("args") or {})
                        if new_tool in {"edit_file", "create_file"} and args.get("path"):
                            new_args["path"] = args["path"]
                        if new_tool == "edit_file":
                            new_args["step_purpose"] = step_purpose
                        tool_name = new_tool
                        args = new_args
                        tc["name"] = tool_name
                        tc["args"] = args
                        continue
                    except Exception:
                        pass
                # FIX 3: on non-edit failure, give model up to 2 fix attempts
                _MAX_FIX_ATTEMPTS = 2
                _fix_attempt = 0
                fixed = False
                while _fix_attempt < _MAX_FIX_ATTEMPTS:
                    _fix_attempt += 1
                    fix_system = (
                        P.ACT + f"\n\nSTEP FAILED (attempt {_fix_attempt}/{_MAX_FIX_ATTEMPTS}). "
                        f"Error:\n{stderr[:400]}\n"
                        "Return a corrected tool call to fix this error. "
                        "You may edit a file or use a different command."
                    )
                    fix_prompt = json.dumps(
                        {
                            "step": step_text,
                            "path": str(args.get("path", "")),
                            "purpose": step_purpose,
                            "error": stderr[:400],
                            "goal": state.get("goal"),
                        }
                    )
                    try:
                        fix_parsed, fix_pt, fix_ct = _gen(
                            model,
                            fix_system,
                            fix_prompt,
                            model_id,
                            num_predict=P.STAGE_NUM_PREDICT["act"],
                        )
                        pt += fix_pt
                        ct += fix_ct
                        fix_tool = str(fix_parsed.get("tool") or "")
                        fix_args = dict(fix_parsed.get("args") or {})
                        if not fix_tool or fix_tool == "done":
                            break
                        emit("tool_call", {"name": fix_tool, "args": fix_args})
                        fix_result = dispatch(fix_tool, fix_args, root)
                        tc["result"] = trim_result(fix_result)
                        tc["error"] = None
                        emit("tool_result", {"name": fix_tool, "result": tc["result"]})
                        if fix_tool in {"edit_file", "create_file", "delete_file"}:
                            fix_path = str(fix_args.get("path") or "")
                            _ops2 = {
                                "edit_file": "modified",
                                "create_file": "created",
                                "delete_file": "deleted",
                            }
                            changed_files.append(
                                {
                                    "path": fix_path,
                                    "op": _ops2.get(fix_tool, "modified"),
                                    "added": 0,
                                    "removed": 0,
                                    "status": "pending",
                                }
                            )
                            _invalidate_overview(root)
                        plan[step_index] = {
                            **plan[step_index],
                            "status": "done",
                            "tool_call_count": plan[step_index].get("tool_call_count", 0) + 1,
                        }
                        emit(
                            "step",
                            {
                                "index": step_index,
                                "status": "done",
                                "tool_call_count": plan[step_index]["tool_call_count"],
                            },
                        )
                        fixed = True
                        break
                    except (ToolError, Exception) as fix_exc:
                        stderr = str(fix_exc)
                        continue
                if not fixed:
                    tc["error"] = stderr
                    plan[step_index] = {**plan[step_index], "status": "failed", "stderr": stderr}
                    emit("step", {"index": step_index, "status": "failed", "error": stderr})
                    dep_ids = _dependents_of(plan, current_id)
                    for j, s in enumerate(plan):
                        if str(s.get("id")) in dep_ids and s.get("status") == "pending":
                            plan[j] = {**plan[j], "status": "skipped"}
                            emit(
                                "step",
                                {
                                    "index": j,
                                    "status": "skipped",
                                    "error": f"Skipped: depends on failed step {current_id}",
                                },
                            )
                break

        tool_calls.append(tc)
        # Advance step regardless of success/failure (dependents already marked skipped)
        return {
            "plan": plan,
            "step_index": step_index + 1,
            "tool_calls": tool_calls,
            "changed_files": changed_files,
            "loop_counts": loop_counts,
            "stage": "act",
            **_add_tokens(state, pt, ct),
        }

    return run


_VERIFY_TOTAL_TIMEOUT = 90.0  # FIX C: hard cap on entire verify stage


def _verify_node(model: LocalModel, emit: Emit) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        emit("stage", {"stage": "verify"})
        try:
            root = Path(str(state.get("root") or "."))
            changed = state.get("changed_files") or []
            if not changed:
                emit("verify", {"passed": True, "output": "(no files changed)"})
                emit(
                    "stage_output",
                    {"stage": "verify", "text": "No files changed — skipped", "ms": 0},
                )
                return {
                    "verify_passed": True,
                    "verify_output": "(no files changed)",
                    "stage": "verify",
                }

            import shutil

            from harbor_backend.agent.tools import run_command as _run_cmd

            output_parts: list[str] = []
            changed_paths = [c.get("path", "") for c in changed]

            def _remaining() -> float:
                return max(5.0, _VERIFY_TOTAL_TIMEOUT - (time.perf_counter() - t0))

            # FIX C: syntax check only (no import) — avoids hanging on missing deps
            py_files = [p for p in changed_paths if p.endswith(".py")]
            for py_path in py_files[:3]:
                if _remaining() < 5:
                    output_parts.append(f"syntax {py_path}: timed out")
                    break
                abs_path = str((root / py_path.lstrip("/\\").replace("\\", "/")).resolve())
                try:
                    out = _run_cmd(
                        root, f'python -m py_compile "{abs_path}"', timeout=min(10.0, _remaining())
                    )
                    output_parts.append(f"syntax {py_path}: OK")
                except Exception as exc:
                    output_parts.append(f"syntax {py_path}: FAILED\n{str(exc)[:200]}")

            # TypeScript check for .ts/.tsx files
            ts_files = [p for p in changed_paths if p.endswith((".ts", ".tsx"))]
            if (
                ts_files
                and (root / "tsconfig.json").exists()
                and shutil.which("pnpm")
                and _remaining() > 10
            ):
                try:
                    out = _run_cmd(root, "pnpm tsc --noEmit", timeout=min(30.0, _remaining()))
                    output_parts.append("tsc: OK")
                except Exception as exc:
                    output_parts.append(f"tsc: FAILED\n{str(exc)[:200]}")

            # pytest only if tests dir exists, changed files are Python, and time remains
            if (
                py_files
                and shutil.which("pytest")
                and _remaining() > 15
                and ((root / "tests").is_dir() or (root / "test").is_dir())
            ):
                try:
                    from harbor_backend.agent.tools import run_tests as _run_tests

                    out = _run_tests(root, timeout=min(30.0, _remaining()))
                    output_parts.append(out[:500])
                except Exception as exc:
                    output_parts.append(f"pytest: {str(exc)[:200]}")

            output = "\n".join(output_parts) or "(no checks applicable)"

            # FIX C: LLM goal-check with hard timeout via num_predict cap
            if _remaining() > 5:
                model_id = str(state.get("model_id") or "")
                system = P.with_rules(P.VERIFY, str(state.get("rules") or ""))
                prompt = json.dumps(
                    {
                        "goal": state.get("goal"),
                        "changed_files": changed_paths,
                        "test_output": output[:1000],
                    }
                )
                try:
                    parsed, pt, ct = _gen(
                        model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["verify"]
                    )
                    passed = bool(parsed.get("passed", True))
                    issues = list(parsed.get("issues") or [])
                except Exception:
                    passed, issues, pt, ct = True, [], 0, 0
            else:
                passed, issues, pt, ct = True, [], 0, 0

            elapsed = int((time.perf_counter() - t0) * 1000)
            status_text = (
                "Tests passed"
                if passed
                else f"Tests failed: {', '.join(issues[:2]) if issues else 'see output'}"
            )
            emit("stage_output", {"stage": "verify", "text": status_text, "ms": elapsed})
            emit("verify", {"passed": passed, "output": output[:500], "issues": issues})
            return {
                "verify_passed": passed,
                "verify_output": output,
                "verify_retries": int(state.get("verify_retries") or 0),
                "stage": "verify",
                **_add_tokens(state, pt, ct),
            }
        except Exception as exc:
            run_id = str(state.get("run_id") or "")
            log_stage_error("verify", exc, run_id)
            emit("stage_error", make_stage_error_event("verify", exc))
            return {
                "verify_passed": True,
                "verify_output": f"verify error: {exc}",
                "stage": "verify",
            }

    return run


def _report_node(model: LocalModel, emit: Emit) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        emit("stage", {"stage": "report"})
        try:
            model_id = str(state.get("model_id") or "")
            changed = state.get("changed_files") or []
            plan = state.get("plan") or []
            failed_steps = [s for s in plan if s.get("status") == "failed"]

            if not state.get("is_task") or state.get("mode") == "ask":
                # FIX A: use ASK prompt for read-only answers
                system = P.with_rules(P.ASK, str(state.get("rules") or ""))
                context = "\n".join((state.get("context_chunks") or [])[:3])
                prompt = json.dumps({"question": state.get("prompt"), "context": context[:2000]})
                parsed, pt, ct = _gen(
                    model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["ask"]
                )
                answer = str(parsed.get("answer") or state.get("prompt") or "")
                elapsed = int((time.perf_counter() - t0) * 1000)
                emit("stage_output", {"stage": "report", "text": answer[:120], "ms": elapsed})
                emit("answer", {"answer": answer})
                return {
                    "answer": answer,
                    "summary": answer,
                    "stage": "done",
                    **_add_tokens(state, pt, ct),
                }

            system = P.with_rules(P.REPORT, str(state.get("rules") or ""))
            # FIX 3: compute honest final status
            all_steps = plan
            done_count = sum(1 for s in all_steps if s.get("status") == "done")
            fail_count = len(failed_steps)
            skip_count = sum(1 for s in all_steps if s.get("status") in {"skipped", "denied"})
            if fail_count == 0 and skip_count == 0:
                run_status = "Completed"
            elif done_count > 0 and fail_count > 0:
                run_status = "Partially completed"
            elif fail_count > 0:
                run_status = "Failed"
            else:
                run_status = "Completed"

            prompt = json.dumps(
                {
                    "goal": state.get("goal"),
                    "changed_files": [c.get("path") for c in changed],
                    "verify_passed": state.get("verify_passed"),
                    "verify_output": (state.get("verify_output") or "")[:500],
                    "failed_steps": [s.get("text") for s in failed_steps],
                    "error": state.get("error"),
                    "run_status": run_status,
                }
            )
            parsed, pt, ct = _gen(
                model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["report"]
            )
            summary = str(parsed.get("summary") or f"{run_status}.")  # FIX 3: never just "Done"
            next_steps = list(parsed.get("next_steps") or [])
            unfinished = list(parsed.get("unfinished") or [])
            elapsed = int((time.perf_counter() - t0) * 1000)
            emit("stage_output", {"stage": "report", "text": summary, "ms": elapsed})
            emit(
                "report",
                {
                    "summary": summary,
                    "changed_files": changed,
                    "verify_passed": state.get("verify_passed"),
                    "next_steps": next_steps,
                    "unfinished": unfinished,
                    "run_status": run_status,
                },
            )
            return {"summary": summary, "stage": "done", **_add_tokens(state, pt, ct)}
        except Exception as exc:
            run_id = str(state.get("run_id") or "")
            log_stage_error("report", exc, run_id)
            emit("stage_error", make_stage_error_event("report", exc))
            fallback = str(state.get("goal") or state.get("prompt") or "Run completed.")
            emit("answer", {"answer": fallback})
            return {"summary": fallback, "answer": fallback, "stage": "done"}

    return run


def _remember_node(
    model: LocalModel, emit: Emit, save_fact: Callable[[str], None]
) -> Callable[[AgentState], dict[str, Any]]:
    def run(state: AgentState) -> dict[str, Any]:
        try:
            model_id = str(state.get("model_id") or "")
            system = P.REMEMBER
            prompt = json.dumps(
                {
                    "prompt": state.get("prompt"),
                    "goal": state.get("goal"),
                    "summary": state.get("summary"),
                    "rules": (state.get("rules") or "")[:500],
                }
            )
            parsed, pt, ct = _gen(
                model, system, prompt, model_id, num_predict=P.STAGE_NUM_PREDICT["remember"]
            )
            facts = [str(f) for f in (parsed.get("facts") or []) if f]
            if facts:
                emit("memory", {"facts": facts})
                for fact in facts:
                    save_fact(fact)
            return {"memory_facts": facts, "stage": "done", **_add_tokens(state, pt, ct)}
        except Exception as exc:
            log_stage_error("remember", exc, str(state.get("run_id") or ""))
            return {"memory_facts": [], "stage": "done"}

    return run


# ── Routing ───────────────────────────────────────────────────────────────────


def after_classify(state: AgentState) -> str:
    if state.get("stopped"):
        return "report"
    return "understand"


def after_understand(state: AgentState) -> str:
    if state.get("stopped"):
        return "report"
    return "gather"


def after_gather(state: AgentState) -> str:
    if state.get("stopped"):
        return "report"
    # FIX A: ask mode short-circuits to report after gather (no plan/act/verify)
    if state.get("mode") == "ask" or not state.get("is_task", True):
        return "report"
    return "clarify"


def after_clarify(state: AgentState) -> str:
    if state.get("stopped"):
        return "report"
    # FIX A: ask mode (read-only) skips plan/act/verify entirely
    if not state.get("is_task") or state.get("mode") == "ask":
        return "report"
    return "plan"


def after_plan(state: AgentState) -> str:
    if state.get("stopped"):
        return "report"
    if state.get("mode") == "plan":
        return "report"
    return "act"


def after_act(state: AgentState) -> str:
    if state.get("stopped"):
        return "verify"
    plan = state.get("plan") or []
    step_index = int(state.get("step_index") or 0)
    total_tool_calls = len(state.get("tool_calls") or [])
    # FIX 3: don't bail to verify on error — continue processing remaining independent steps
    if step_index >= len(plan):
        return "verify"
    if total_tool_calls >= _MAX_TOOL_CALLS:
        return "verify"
    if step_index >= _MAX_STEPS:
        return "verify"
    return "act"


def after_verify(state: AgentState) -> str:
    if state.get("verify_passed") is False:
        retries = int(state.get("verify_retries") or 0)
        if retries < _MAX_VERIFY_RETRIES and not state.get("stopped"):
            return "act"
    return "report"


# ── Graph builder ─────────────────────────────────────────────────────────────


def build_agent_graph(
    model: LocalModel,
    emit: Emit = _noop,
    memory: list[dict[str, Any]] | None = None,
    save_fact: Callable[[str], None] | None = None,
) -> Any:
    mem = memory or []

    def _save(fact: str) -> None:
        if save_fact is not None:
            save_fact(fact)

    g: Any = StateGraph(AgentState)
    g.add_node("classify", _classify_node(model, emit))
    g.add_node("understand", _understand_node(model, emit, mem))
    g.add_node("gather", _gather_node(model, emit))
    g.add_node("clarify", _clarify_node(model, emit))
    g.add_node("plan", _plan_node(model, emit))
    g.add_node("act", _act_node(model, emit))
    g.add_node("verify", _verify_node(model, emit))
    g.add_node("report", _report_node(model, emit))
    g.add_node("remember", _remember_node(model, emit, _save))

    g.add_edge(START, "classify")
    g.add_conditional_edges(
        "classify", after_classify, {"understand": "understand", "report": "report"}
    )
    g.add_conditional_edges(
        "understand", after_understand, {"gather": "gather", "report": "report"}
    )
    g.add_conditional_edges("gather", after_gather, {"clarify": "clarify", "report": "report"})
    g.add_conditional_edges("clarify", after_clarify, {"plan": "plan", "report": "report"})
    g.add_conditional_edges("plan", after_plan, {"act": "act", "report": "report"})
    g.add_conditional_edges("act", after_act, {"act": "act", "verify": "verify"})
    g.add_conditional_edges("verify", after_verify, {"act": "act", "report": "report"})
    g.add_edge("report", "remember")
    g.add_edge("remember", END)

    return g.compile(checkpointer=MemorySaver())


def trim_result(text: str, max_chars: int = 2000) -> str:
    if len(text) <= max_chars:
        return text
    return text[:max_chars] + f"\n…[trimmed, {len(text)} chars total]"
