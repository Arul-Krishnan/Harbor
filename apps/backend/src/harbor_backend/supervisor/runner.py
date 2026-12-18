"""Supervisor runner: orchestrates subagents with resource-aware scheduling.

Patterns:
  sequential  – run agents one after another, passing context forward
  parallel    – fan-out for independent subtasks (local runs one at a time)
  reviewer-loop – coder then reviewer until approved or max_rounds
  debate      – two agents give opinions, supervisor picks the better one

Honest status rules:
  - A failed subagent marks its stage "failed" with the real error.
  - Dependent stages after a failure are "skipped".
  - The summary says "Team run failed at <stage>: <reason>" on any failure.
  - No retry for 404 / model-not-found (fail fast).
  - Retry timeouts and 5xx with backoff, max 2 times.
  - reviewer-loop only runs if coder succeeded; stops on failure or approval.
"""

from __future__ import annotations

import json
import logging
import time
from typing import Any

from harbor_backend.orchestration.graph import LocalModel
from harbor_backend.providers.json_text import parse_model_json
from harbor_backend.supervisor.schema import SubagentResult, TeamRunStep

logger = logging.getLogger(__name__)
agent_logger = logging.getLogger("harbor.agent")

_SUPERVISOR_SYSTEM = (
    "You are a supervisor AI. You receive subagent results and produce a final summary. "
    'Reply with one JSON object: {"summary": "...", "status": "done"|"needs-revision", '
    '"next_agent": "agent_id or null"}.'
)

_SUBAGENT_SYSTEM = (
    "You are a subagent. Complete the assigned task and reply with one JSON object: "
    '{"summary": "...", "files_changed": ["path"], "evidence": "...", "status": "done"|"failed"}.'
)

# Errors that should not be retried
_NO_RETRY_MESSAGES = ("not installed", "isn't installed", "not found", "wrong endpoint", "404")

_MAX_RETRIES = 2
_RETRY_BACKOFF = [1.0, 3.0]


def _is_no_retry(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(phrase in msg for phrase in _NO_RETRY_MESSAGES)


def run_team(
    steps: list[TeamRunStep],
    prompt: str,
    root: str,
    model: LocalModel,
    model_id: str,
    bot_system_prompts: dict[str, str],
    emit: Any = None,
    max_reviewer_rounds: int | None = None,
) -> dict[str, Any]:
    """Run a team of subagents and return aggregated results."""
    results: list[SubagentResult] = []
    total_pt = 0
    total_ct = 0
    context: dict[str, Any] = {"prompt": prompt, "root": root}
    started = time.perf_counter()
    failed_at: str | None = None
    failed_reason: str | None = None

    def _emit(event: str, data: dict[str, Any]) -> None:
        if emit:
            emit(event, data)

    for step in steps:
        if failed_at is not None:
            # Skip all remaining steps after a failure
            _emit("team_step", {"stepId": step.id, "kind": step.kind, "status": "skipped"})
            continue

        _emit("team_step", {"stepId": step.id, "kind": step.kind, "status": "running"})
        step_failed = False

        if step.kind == "sequential":
            ids = step.agent_ids or step.bot_ids
            for agent_id in ids:
                result, pt, ct = _run_subagent(
                    agent_id, context, model, model_id, bot_system_prompts, _emit
                )
                results.append(result)
                total_pt += pt
                total_ct += ct
                context[agent_id] = result.summary
                if result.status == "failed":
                    step_failed = True
                    failed_at = f"{step.id}/{agent_id}"
                    failed_reason = result.error or "subagent failed"
                    _emit(
                        "team_step",
                        {
                            "stepId": step.id,
                            "status": "failed",
                            "agentId": agent_id,
                            "error": failed_reason,
                        },
                    )
                    break

        elif step.kind == "parallel":
            ids = step.agent_ids or step.bot_ids
            for agent_id in ids:
                result, pt, ct = _run_subagent(
                    agent_id, context, model, model_id, bot_system_prompts, _emit
                )
                results.append(result)
                total_pt += pt
                total_ct += ct
                context[agent_id] = result.summary
                if result.status == "failed":
                    step_failed = True
                    failed_at = f"{step.id}/{agent_id}"
                    failed_reason = result.error or "subagent failed"

        elif step.kind == "reviewer-loop":
            ids = step.agent_ids or step.bot_ids
            if len(ids) < 2:
                continue
            coder_id, reviewer_id = ids[0], ids[1]
            max_rounds = max_reviewer_rounds if max_reviewer_rounds is not None else step.max_rounds
            approved = False
            for round_num in range(max_rounds):
                _emit("team_step", {"stepId": step.id, "round": round_num + 1, "status": "running"})
                coder_result, pt, ct = _run_subagent(
                    coder_id, context, model, model_id, bot_system_prompts, _emit
                )
                results.append(coder_result)
                total_pt += pt
                total_ct += ct
                context[coder_id] = coder_result.summary

                if coder_result.status == "failed":
                    step_failed = True
                    failed_at = f"{step.id}/{coder_id}"
                    failed_reason = coder_result.error or "coder failed"
                    _emit(
                        "team_step",
                        {
                            "stepId": step.id,
                            "status": "failed",
                            "agentId": coder_id,
                            "error": failed_reason,
                        },
                    )
                    break

                review_result, pt2, ct2 = _run_subagent(
                    reviewer_id, context, model, model_id, bot_system_prompts, _emit
                )
                results.append(review_result)
                total_pt += pt2
                total_ct += ct2
                context[reviewer_id] = review_result.summary

                if review_result.status == "failed":
                    step_failed = True
                    failed_at = f"{step.id}/{reviewer_id}"
                    failed_reason = review_result.error or "reviewer failed"
                    _emit(
                        "team_step",
                        {
                            "stepId": step.id,
                            "status": "failed",
                            "agentId": reviewer_id,
                            "error": failed_reason,
                        },
                    )
                    break

                summary_lower = review_result.summary.lower()
                if "approved" in summary_lower or "lgtm" in summary_lower:
                    approved = True
                    break
                context["review_feedback"] = review_result.summary

            if step_failed:
                pass  # already handled above
            elif not approved:
                _emit("team_step", {"stepId": step.id, "status": "max-rounds-reached"})

        elif step.kind == "debate":
            ids = step.agent_ids or step.bot_ids
            if len(ids) < 2:
                continue
            opinions: list[str] = []
            for agent_id in ids:
                result, pt, ct = _run_subagent(
                    agent_id, context, model, model_id, bot_system_prompts, _emit
                )
                results.append(result)
                total_pt += pt
                total_ct += ct
                opinions.append(f"{agent_id}: {result.summary}")

            sup_prompt = json.dumps({"opinions": opinions, "task": prompt})
            agent_logger.info("supervisor debate | model=%s", model_id or "auto")
            sup_result = model.generate(
                system=_SUPERVISOR_SYSTEM, prompt=sup_prompt, model_id=model_id
            )
            parsed = parse_model_json(sup_result.text) or {}
            context["debate_winner"] = parsed.get("summary", opinions[0] if opinions else "")
            total_pt += sup_result.prompt_tokens
            total_ct += sup_result.completion_tokens

        if failed_at is not None and not step_failed:
            # parallel step had a failure
            _emit(
                "team_step",
                {
                    "stepId": step.id,
                    "status": "failed",
                    "error": failed_reason,
                },
            )
        elif not step_failed and failed_at is None:
            _emit("team_step", {"stepId": step.id, "status": "done"})

    # Final supervisor summary
    overall_status = "failed" if failed_at else "done"
    if failed_at:
        final_summary = f"Team run failed at {failed_at}: {failed_reason}"
    else:
        summary_prompt = json.dumps(
            {
                "task": prompt,
                "results": [
                    {"agentId": r.agent_id, "summary": r.summary, "status": r.status}
                    for r in results
                ],
            }
        )
        try:
            agent_logger.info("supervisor summary | model=%s", model_id or "auto")
            sup = model.generate(
                system=_SUPERVISOR_SYSTEM, prompt=summary_prompt, model_id=model_id
            )
            parsed_sup = parse_model_json(sup.text) or {}
            final_summary = str(parsed_sup.get("summary") or "Team run complete.")
            total_pt += sup.prompt_tokens
            total_ct += sup.completion_tokens
        except Exception as exc:
            logger.warning("supervisor summary failed: %s", exc)
            final_summary = "Team run complete."

    runtime_ms = int((time.perf_counter() - started) * 1000)
    return {
        "results": [r.model_dump(by_alias=True) for r in results],
        "summary": final_summary,
        "promptTokens": total_pt,
        "completionTokens": total_ct,
        "runtimeMs": runtime_ms,
        "status": overall_status,
        "failedAt": failed_at,
    }


def _run_subagent(
    agent_id: str,
    context: dict[str, Any],
    model: LocalModel,
    model_id: str,
    bot_system_prompts: dict[str, str],
    emit: Any,
) -> tuple[SubagentResult, int, int]:
    started = time.perf_counter()
    emit("subagent_start", {"agentId": agent_id})
    system = bot_system_prompts.get(agent_id, _SUBAGENT_SYSTEM)
    prompt = json.dumps(
        {
            "task": context.get("prompt", ""),
            "context": {k: str(v)[:500] for k, v in context.items() if k != "prompt"},
            "agentId": agent_id,
        }
    )

    last_exc: Exception | None = None
    for attempt in range(_MAX_RETRIES + 1):
        if attempt > 0:
            backoff = _RETRY_BACKOFF[min(attempt - 1, len(_RETRY_BACKOFF) - 1)]
            logger.info("subagent %s retry %d after %.1fs", agent_id, attempt, backoff)
            time.sleep(backoff)

        agent_logger.info(
            "subagent_call | agent=%s model=%s attempt=%d",
            agent_id,
            model_id or "auto",
            attempt,
        )
        try:
            result = model.generate(system=system, prompt=prompt, model_id=model_id)
            parsed = parse_model_json(result.text) or {}
            summary = str(parsed.get("summary") or result.text[:500])
            files_changed = [str(f) for f in (parsed.get("files_changed") or [])]
            evidence = str(parsed.get("evidence") or "")
            status = "done" if parsed.get("status") != "failed" else "failed"
            runtime_ms = int((time.perf_counter() - started) * 1000)
            agent_logger.info(
                "subagent_done | agent=%s status=%s runtime_ms=%d",
                agent_id,
                status,
                runtime_ms,
            )
            emit("subagent_done", {"agentId": agent_id, "status": status, "runtimeMs": runtime_ms})
            return (
                SubagentResult(
                    agentId=agent_id,
                    status=status,
                    summary=summary,
                    filesChanged=files_changed,
                    evidence=evidence,
                    promptTokens=result.prompt_tokens,
                    completionTokens=result.completion_tokens,
                    runtimeMs=runtime_ms,
                ),
                result.prompt_tokens,
                result.completion_tokens,
            )
        except Exception as exc:
            last_exc = exc
            agent_logger.error(
                "subagent_error | agent=%s model=%s attempt=%d error=%s",
                agent_id,
                model_id or "auto",
                attempt,
                exc,
            )
            # Fail fast on 404 / model-not-found — no retry
            if _is_no_retry(exc):
                break
            # Retry on timeout / 5xx / 429
            if attempt < _MAX_RETRIES:
                continue
            break

    runtime_ms = int((time.perf_counter() - started) * 1000)
    error_msg = str(last_exc) if last_exc else "Unknown error"
    emit(
        "subagent_done",
        {"agentId": agent_id, "status": "failed", "error": error_msg, "runtimeMs": runtime_ms},
    )
    return (
        SubagentResult(
            agentId=agent_id,
            status="failed",
            summary="",
            filesChanged=[],
            evidence="",
            promptTokens=0,
            completionTokens=0,
            runtimeMs=runtime_ms,
            error=error_msg,
        ),
        0,
        0,
    )
