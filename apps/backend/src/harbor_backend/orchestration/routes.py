"""Registry and workflow routes. Generation goes through the selected local provider."""

import json
from typing import Any, cast

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.agents.development import development_agents, development_steps
from harbor_backend.auth import require_token
from harbor_backend.clock import to_iso
from harbor_backend.orchestration.graph import Orchestrator, WorkflowError, build_model
from harbor_backend.orchestration.registry import AgentRecord, AgentRegistry, PermissionError
from harbor_backend.reviews.service import role_model

router = APIRouter()
_ORCHESTRATOR = Orchestrator()


def drop_task_memory(task_id: str) -> None:
    """Test hook: drop the in-process graph so resume must reload SQLite."""
    _ORCHESTRATOR.forget(task_id)


def _registry(request: Request) -> AgentRegistry:
    return AgentRegistry(request.app.state.services.database)


@router.get("/agents")
async def list_agents(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    agents = await _registry(request).list_agents()
    return {"agents": [item.model_dump(by_alias=True) for item in agents]}


@router.post("/agents")
async def upsert_agent(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    try:
        record = AgentRecord.model_validate(payload)
    except (PermissionError, ValueError) as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    await _registry(request).upsert(record)
    return {"id": record.id}


@router.delete("/agents/{agent_id}")
async def delete_agent(
    agent_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    await _registry(request).remove(agent_id)
    return {"deleted": agent_id}


@router.post("/workflows/development")
async def run_development(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    registry = _registry(request)
    for record in development_agents():
        await registry.upsert(record)
    steps = development_steps()
    body = {
        "workflowId": "development",
        "steps": steps,
        "context": dict(payload.get("context") or {}),
    }
    return await run_workflow(body, request)


@router.post("/workflows/run")
async def run_workflow(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    settings = request.app.state.services.settings
    try:
        model = build_model(settings.provider, settings.engine_url, settings.allow_remote)
    except WorkflowError as exc:
        raise _error(409, "no_provider", str(exc)) from exc
    agents = await _load_agents(request, payload.get("steps") or [])
    _fill_catalog_models(agents, settings.hardware_profile)
    if _producer_approves(list(payload.get("steps") or [])):
        raise _error(400, "workflow_failed", "The producing agent cannot approve its own patch.")
    try:
        result = _ORCHESTRATOR.run(
            str(payload.get("workflowId") or "workflow"),
            list(payload.get("steps") or []),
            agents,
            model,
            dict(payload.get("context") or {}),
        )
    except (WorkflowError, KeyError) as exc:
        raise _error(400, "workflow_failed", str(exc)) from exc
    await _save(request, result, payload)
    return _view(result)


@router.get("/workflows/{task_id}")
async def get_workflow(
    task_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    row = await _task(request, task_id)
    return json.loads(str(row["state_json"]))


@router.post("/workflows/{task_id}/resume")
async def resume_workflow(
    task_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    row = await _task(request, task_id)
    saved = json.loads(str(row["state_json"]))
    if saved.get("status") != "waiting-approval":
        raise _error(409, "workflow_failed", "This task is not waiting for approval.")
    approved = bool(payload.get("approved"))
    settings = request.app.state.services.settings
    try:
        model = build_model(settings.provider, settings.engine_url, settings.allow_remote)
        agents = await _load_agents(request, list(saved.get("steps") or []))
        result = _ORCHESTRATOR.resume(task_id, approved, saved, agents, model)
    except WorkflowError as exc:
        raise _error(409, "workflow_failed", str(exc)) from exc
    await _save(request, result, saved)
    return _view(result)


async def _load_agents(request: Request, steps: list[dict[str, Any]]) -> dict[str, AgentRecord]:
    needed: set[str] = set()
    for step in steps:
        if step.get("agentId"):
            needed.add(str(step["agentId"]))
        raw_value = step.get("agentIds")
        raw_ids = cast(list[object], raw_value) if isinstance(raw_value, list) else []
        for agent_id in raw_ids:
            needed.add(str(agent_id))
    found: dict[str, AgentRecord] = {}
    registry = _registry(request)
    for agent_id in needed:
        record = await registry.get(agent_id)
        if record is None:
            raise HTTPException(
                status_code=404,
                detail={"code": "not_found", "message": f"Unknown agent {agent_id}."},
            )
        found[agent_id] = record
    return found


async def _save(request: Request, result: dict[str, Any], payload: dict[str, Any]) -> None:
    stored = _view(result)
    stored["steps"] = payload.get("steps") or result.get("steps") or []
    stored["values"] = result.get("values") or {}
    clock = request.app.state.services.clock
    await request.app.state.services.database.execute(
        """
        INSERT INTO workflow_tasks (
            id, workflow_id, status, state_json,
            prompt_tokens, completion_tokens, runtime_ms, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            state_json = excluded.state_json,
            prompt_tokens = excluded.prompt_tokens,
            completion_tokens = excluded.completion_tokens,
            runtime_ms = excluded.runtime_ms,
            updated_at = excluded.updated_at
        """,
        (
            result["id"],
            result["workflowId"],
            result["status"],
            json.dumps(stored),
            result["promptTokens"],
            result["completionTokens"],
            result["runtimeMs"],
            to_iso(clock.now()),
        ),
    )


async def _task(request: Request, task_id: str) -> Any:
    row = await request.app.state.services.database.fetchone(
        "SELECT state_json FROM workflow_tasks WHERE id = ?",
        (task_id,),
    )
    if row is None:
        raise _error(404, "not_found", "Unknown task.")
    return row


def _fill_catalog_models(agents: dict[str, AgentRecord], profile: str) -> None:
    for record in agents.values():
        raw_ids = record.model_assignment.get("modelIds")
        chosen = cast(list[object], raw_ids) if isinstance(raw_ids, list) else []
        if chosen:
            continue
        record.model_assignment["modelIds"] = [role_model(profile, record.role)]


def _producer_approves(steps: list[dict[str, Any]]) -> bool:
    producers: set[str] = set()
    approvers: set[str] = set()
    for step in steps:
        agent_id = step.get("agentId")
        if step.get("writes") == "patch" and agent_id:
            producers.add(str(agent_id))
        if step.get("kind") == "approval" and agent_id:
            approvers.add(str(agent_id))
    return bool(producers & approvers)


def _error(status: int, code: str, message: str) -> HTTPException:
    detail = {"code": code, "message": message}
    return HTTPException(status_code=status, detail=detail)


def _view(result: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": result["id"],
        "workflowId": result["workflowId"],
        "status": result["status"],
        "promptTokens": result["promptTokens"],
        "completionTokens": result["completionTokens"],
        "runtimeMs": result["runtimeMs"],
        "context": result.get("context") or {},
        "completed": result.get("completed") or [],
        "approvalPrompt": result.get("approvalPrompt"),
        "error": result.get("error"),
    }
