"""Supervisor routes: team runs, saved workflows, subagent status."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from harbor_backend.auth import require_token
from harbor_backend.bots.store import BotStore
from harbor_backend.chat.routes import _resolve_provider  # pyright: ignore[reportPrivateUsage]
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.models.local_engines import read_engines
from harbor_backend.orchestration.graph import WorkflowError, build_model
from harbor_backend.providers.resolver import preflight_check
from harbor_backend.supervisor.runner import run_team
from harbor_backend.supervisor.schema import TeamRunRecord, TeamRunRequest, TeamRunStep

router = APIRouter()

# In-process team run registry
_TEAM_RUNS: dict[str, dict[str, Any]] = {}


def _db(request: Request) -> Any:
    return request.app.state.services.database


def _settings(request: Request) -> Any:
    return request.app.state.services.settings


def _clock(request: Request) -> Any:
    return request.app.state.services.clock


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _ollama_url(settings: Any) -> str:
    engines = read_engines(settings.data_dir)
    return engines.get("ollamaUrl") or "http://127.0.0.1:11434"


# ── Preflight ─────────────────────────────────────────────────────────────────

@router.post("/supervisor/preflight")
async def preflight(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Check every subagent's model before starting a team run."""
    settings = _settings(request)
    steps = list(payload.get("steps") or [])
    model_id = str(payload.get("modelId") or "")

    # Collect bot roles
    bot_store = BotStore(_db(request))
    bot_roles: dict[str, str] = {}
    for step in steps:
        for bot_id in (step.get("botIds") or []):
            bot = await bot_store.get(bot_id)
            if bot:
                bot_roles[bot_id] = bot.role
            else:
                bot_roles[bot_id] = bot_id

    base_url = _ollama_url(settings)
    profile = settings.hardware_profile
    checks = preflight_check(steps, bot_roles, base_url, model_id, profile)
    all_ok = all(c["ok"] for c in checks)
    return {"ok": all_ok, "checks": checks}


# ── Team run (SSE streaming) ──────────────────────────────────────────────────
@router.post("/supervisor/run")
async def start_team_run(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> StreamingResponse:
    settings = _settings(request)
    try:
        req = TeamRunRequest.model_validate(payload)
    except Exception as exc:
        raise _err(400, "invalid_request", str(exc)) from exc

    root_str = req.root
    if root_str:
        try:
            root_path = DirectoryResolver().resolve_directory(root_str)
            root_str = str(root_path)
        except Exception:
            pass

    try:
        provider, engine_url = _resolve_provider(settings)
        model = build_model(provider, engine_url, settings.allow_remote)
    except WorkflowError as exc:
        raise _err(409, "no_provider", str(exc)) from exc

    run_id = uuid4().hex
    clock = _clock(request)

    # Load bot system prompts and resolve model_id for each subagent
    bot_store = BotStore(_db(request))
    bot_system_prompts: dict[str, str] = {}
    bot_roles: dict[str, str] = {}
    for step in req.steps:
        for bot_id in step.bot_ids:
            bot = await bot_store.get(bot_id)
            if bot:
                bot_system_prompts[bot_id] = bot.system_prompt
                bot_roles[bot_id] = bot.role

    # Resolve the model_id once (used for all subagents)
    from harbor_backend.providers.resolver import resolve_model, ModelNotInstalledError
    base_url = _ollama_url(settings)
    resolved_model_id = req.model_id
    if provider == "ollama" and not resolved_model_id:
        try:
            resolved_model_id, notice = resolve_model(
                "", "senior-developer", base_url, settings.hardware_profile
            )
            if notice:
                import logging
                logging.getLogger(__name__).info("team run model resolved: %s", notice)
        except ModelNotInstalledError as exc:
            raise _err(409, "no_model", str(exc)) from exc

    loop = asyncio.get_event_loop()
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

    def emit(event: str, data: dict[str, Any]) -> None:
        loop.call_soon_threadsafe(queue.put_nowait, {"event": event, "data": data})

    record = TeamRunRecord(
        id=run_id,
        workflowId=req.workflow_id,
        status="running",
        prompt=req.prompt,
        root=root_str,
        steps=[s.model_dump(by_alias=True) for s in req.steps],
        results=[],
        summary="",
        promptTokens=0,
        completionTokens=0,
        runtimeMs=0,
        created_at=to_iso(clock.now()),
    )
    _TEAM_RUNS[run_id] = {"record": record, "stopped": False}

    def run_thread() -> None:
        try:
            result = run_team(
                steps=req.steps,
                prompt=req.prompt,
                root=root_str,
                model=model,
                model_id=resolved_model_id,
                bot_system_prompts=bot_system_prompts,
                emit=emit,
            )
            loop.call_soon_threadsafe(queue.put_nowait, {"event": "team_done", "data": result})
        except Exception as exc:
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {"event": "team_error", "data": {"message": str(exc)}},
            )
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    async def stream() -> AsyncGenerator[str, None]:
        yield _sse("team_start", {"runId": run_id, "workflowId": req.workflow_id})
        future = loop.run_in_executor(None, run_thread)
        while True:
            item = await queue.get()
            if item is None:
                break
            yield _sse(item["event"], item["data"])
        await future
        # Persist final record
        entry = _TEAM_RUNS.get(run_id)
        if entry:
            rec = entry["record"]
            await _save_run(request, rec)
        _TEAM_RUNS.pop(run_id, None)
        yield _sse("team_end", {"runId": run_id})

    return StreamingResponse(stream(), media_type="text/event-stream")


@router.post("/supervisor/run/{run_id}/stop")
async def stop_team_run(
    run_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    entry = _TEAM_RUNS.get(run_id)
    if entry:
        entry["stopped"] = True
    return {"stopped": True, "runId": run_id}


@router.get("/supervisor/runs")
async def list_team_runs(
    request: Request,
    root: str = "",
    _: None = Depends(require_token),
) -> dict[str, Any]:
    sql = "SELECT document FROM team_runs ORDER BY created_at DESC LIMIT 50"
    params: tuple[object, ...] = ()
    if root:
        sql = "SELECT document FROM team_runs WHERE root = ? ORDER BY created_at DESC LIMIT 50"
        params = (root,)
    rows = await _db(request).fetchall(sql, params)
    runs = []
    for row in rows:
        try:
            runs.append(json.loads(str(row["document"])))
        except Exception:
            pass
    return {"runs": runs}


@router.get("/supervisor/runs/{run_id}")
async def get_team_run(
    run_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    row = await _db(request).fetchone(
        "SELECT document FROM team_runs WHERE id = ?", (run_id,)
    )
    if row is None:
        raise _err(404, "not_found", "Team run not found.")
    return json.loads(str(row["document"]))


# ── Saved workflows ───────────────────────────────────────────────────────────

@router.get("/supervisor/workflows")
async def list_workflows(
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    rows = await _db(request).fetchall(
        "SELECT document FROM saved_workflows ORDER BY created_at DESC"
    )
    workflows = []
    for row in rows:
        try:
            workflows.append(json.loads(str(row["document"])))
        except Exception:
            pass
    return {"workflows": workflows}


@router.put("/supervisor/workflows/{workflow_id}")
async def save_workflow(
    workflow_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    clock = _clock(request)
    payload["id"] = workflow_id
    payload["updatedAt"] = to_iso(clock.now())
    await _db(request).execute(
        """
        INSERT INTO saved_workflows (id, document, created_at)
        VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET document = excluded.document
        """,
        (workflow_id, json.dumps(payload), to_iso(clock.now())),
    )
    return payload


@router.delete("/supervisor/workflows/{workflow_id}")
async def delete_workflow(
    workflow_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    await _db(request).execute(
        "DELETE FROM saved_workflows WHERE id = ?", (workflow_id,)
    )
    return {"deleted": workflow_id}


# ── Helpers ───────────────────────────────────────────────────────────────────

async def _save_run(request: Request, record: TeamRunRecord) -> None:
    doc = record.model_dump(by_alias=True)
    await _db(request).execute(
        """
        INSERT INTO team_runs (id, root, document, created_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET document = excluded.document
        """,
        (record.id, record.root, json.dumps(doc), record.created_at),
    )
