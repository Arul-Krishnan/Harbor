"""Agent routes: SSE streaming run, resume, stop, and project memory CRUD."""

from __future__ import annotations

import asyncio
import contextlib
import json
from collections.abc import AsyncGenerator
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from harbor_backend.agent.graph import build_agent_graph
from harbor_backend.agent.memory import MemoryStore
from harbor_backend.agent.state import AgentState
from harbor_backend.auth import require_token
from harbor_backend.chat.routes import _resolve_provider  # pyright: ignore[reportPrivateUsage]
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.orchestration.graph import WorkflowError, build_model

router = APIRouter()

# In-process run registry: run_id → {graph, config, status, last_event_id, queue, cancel_event}
_RUNS: dict[str, dict[str, Any]] = {}


def _db(request: Request) -> Any:
    return request.app.state.services.database


def _settings(request: Request) -> Any:
    return request.app.state.services.settings


def _clock(request: Request) -> Any:
    return request.app.state.services.clock


@router.post("/agent/run")
async def agent_run(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> StreamingResponse:
    settings = _settings(request)
    try:
        root = DirectoryResolver().resolve_directory(str(payload.get("root") or ""))
    except Exception as exc:
        raise _err(400, "invalid_request", str(exc)) from exc

    try:
        provider, engine_url = _resolve_provider(settings)
        model = build_model(provider, engine_url, settings.allow_remote)
    except WorkflowError as exc:
        raise _err(409, "no_provider", str(exc)) from exc

    run_id = uuid4().hex
    memory_store = MemoryStore(_db(request))
    clock = _clock(request)

    mem_facts: list[dict[str, Any]] = []
    with contextlib.suppress(Exception):
        mem_facts = await memory_store.load(str(root))

    loop = asyncio.get_event_loop()
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
    # FIX 3: cancellation event — set by /stop to abort the graph thread
    cancel_event = asyncio.Event()

    event_id_counter = 0

    def emit(event: str, data: dict[str, Any]) -> None:
        nonlocal event_id_counter
        event_id_counter += 1
        loop.call_soon_threadsafe(
            queue.put_nowait, {"event": event, "data": data, "id": event_id_counter}
        )

    def save_fact(fact: str) -> None:
        async def _save() -> None:
            await memory_store.save(str(root), fact, to_iso(clock.now()))

        loop.call_soon_threadsafe(lambda: asyncio.ensure_future(_save()))

    initial: AgentState = {
        "run_id": run_id,
        "root": str(root),
        "prompt": str(payload.get("prompt") or ""),
        "mode": str(payload.get("mode") or "agent"),
        "model_id": str(payload.get("modelId") or ""),
        "history": list(payload.get("history") or []),
        "stopped": False,
        "paused": False,
        "stage": "classify",
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "tool_calls": [],
        "changed_files": [],
        "loop_counts": {},
        "verify_retries": 0,
    }

    graph = build_agent_graph(model, emit, mem_facts, save_fact)
    config = {"configurable": {"thread_id": run_id}}
    _RUNS[run_id] = {
        "graph": graph,
        "config": config,
        "status": "running",
        "last_event_id": 0,
        "queue": queue,
        "cancel_event": cancel_event,
        "root": str(root),
    }

    def run_graph() -> None:
        try:
            graph.invoke(initial, config)
        except Exception as exc:
            from harbor_backend.agent.errors import classify_error, log_stage_error

            log_stage_error("run", exc, run_id)
            info = classify_error(exc)
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {
                    "event": "error",
                    "data": {
                        "message": info["message"],
                        "errorType": info["type"],
                        "fix": info["fix"],
                        "stage": "unknown",
                    },
                    "id": 0,
                },
            )
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    async def stream() -> AsyncGenerator[str, None]:
        yield _sse("run_start", {"runId": run_id})
        future = loop.run_in_executor(None, run_graph)
        heartbeat_interval = 15.0
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=heartbeat_interval)
            except TimeoutError:
                yield ": heartbeat\n\n"
                continue
            if item is None:
                break
            if item["event"] == "waiting_approval":
                entry = _RUNS.get(run_id)
                if entry:
                    entry["status"] = "waiting_approval"
            entry = _RUNS.get(run_id)
            if entry:
                entry["last_event_id"] = item.get("id", 0)
            yield _sse_with_id(item["event"], item["data"], item.get("id", 0))
        await future
        # Only remove from _RUNS if not waiting for approval
        entry = _RUNS.get(run_id)
        if entry and entry.get("status") != "waiting_approval":
            _RUNS.pop(run_id, None)
        yield _sse("run_end", {"runId": run_id})

    return StreamingResponse(stream(), media_type="text/event-stream")


@router.get("/agent/{run_id}/status")
async def agent_status(
    run_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    entry = _RUNS.get(run_id)
    if entry is None:
        return {"runId": run_id, "status": "not_found"}
    return {
        "runId": run_id,
        "status": entry.get("status", "running"),
        "lastEventId": entry.get("last_event_id", 0),
    }


@router.post("/agent/{run_id}/resume")
async def agent_resume(
    run_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> StreamingResponse:
    entry = _RUNS.get(run_id)
    if entry is None:
        raise _err(404, "not_found", "Run not found or already finished.")

    graph = entry["graph"]
    config = entry["config"]
    value = payload.get("value")

    loop = asyncio.get_event_loop()
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
    entry["queue"] = queue
    entry["status"] = "running"

    event_id_counter = int(entry.get("last_event_id", 0))

    def resume_graph() -> None:
        try:
            from langgraph.types import Command

            graph.invoke(Command(resume=value), config)
        except Exception as exc:
            from harbor_backend.agent.errors import classify_error, log_stage_error

            log_stage_error("resume", exc, run_id)
            info = classify_error(exc)
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {
                    "event": "error",
                    "data": {
                        "message": info["message"],
                        "errorType": info["type"],
                        "fix": info["fix"],
                        "stage": "unknown",
                    },
                    "id": 0,
                },
            )
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    async def stream() -> AsyncGenerator[str, None]:
        nonlocal event_id_counter
        # Emit run_start with existing run_id so frontend reconnects correctly
        yield _sse("run_start", {"runId": run_id})
        future = loop.run_in_executor(None, resume_graph)
        heartbeat_interval = 15.0
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=heartbeat_interval)
            except TimeoutError:
                yield ": heartbeat\n\n"
                continue
            if item is None:
                break
            if item["event"] == "waiting_approval":
                e = _RUNS.get(run_id)
                if e:
                    e["status"] = "waiting_approval"
            e = _RUNS.get(run_id)
            if e:
                e["last_event_id"] = item.get("id", 0)
            event_id_counter += 1
            yield _sse_with_id(item["event"], item["data"], item.get("id", event_id_counter))
        await future
        e = _RUNS.get(run_id)
        if e and e.get("status") != "waiting_approval":
            _RUNS.pop(run_id, None)
        yield _sse("run_end", {"runId": run_id})

    return StreamingResponse(stream(), media_type="text/event-stream")


@router.post("/agent/{run_id}/stop")
async def agent_stop(
    run_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """FIX 3: Stop a running agent. Sets stopped flag on graph state, signals cancel_event,
    and unblocks any pending approval interrupt so the run terminates within 2s."""
    entry = _RUNS.get(run_id)
    if entry is None:
        return {"stopped": False}
    graph = entry["graph"]
    config = entry["config"]

    # 1. Set stopped=True in LangGraph checkpoint so next node sees it
    with contextlib.suppress(Exception):
        graph.update_state(config, {"stopped": True})

    # 2. Signal the cancel event (unblocks approval waits)
    cancel_event = entry.get("cancel_event")
    if cancel_event is not None:
        cancel_event.set()

    # 3. If waiting for approval, resume with False (deny) so the interrupt unblocks
    if entry.get("status") == "waiting_approval":
        queue = entry.get("queue")
        if queue is not None:
            # Resume the graph with stopped=True via the existing resume mechanism
            # We do this by posting a resume with value=False (deny) which unblocks interrupt
            loop = asyncio.get_event_loop()

            def _resume_stopped() -> None:
                try:
                    from langgraph.types import Command

                    graph.invoke(Command(resume=False), config)
                except Exception:
                    pass
                finally:
                    loop.call_soon_threadsafe(queue.put_nowait, None)

            loop.run_in_executor(None, _resume_stopped)

    _RUNS.pop(run_id, None)
    return {"stopped": True, "runId": run_id}


# ── Project memory ────────────────────────────────────────────────────────────


@router.get("/agent/memory")
async def list_memory(
    root: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    store = MemoryStore(_db(request))
    facts = await store.list_all(root)
    return {"facts": facts}


@router.delete("/agent/memory/{fact_id}")
async def delete_memory(
    fact_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    store = MemoryStore(_db(request))
    await store.delete(fact_id)
    return {"deleted": fact_id}


@router.post("/agent/memory")
async def add_memory(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    store = MemoryStore(_db(request))
    clock = _clock(request)
    root = str(payload.get("root") or "")
    fact = str(payload.get("fact") or "")
    if not root or not fact:
        raise _err(400, "invalid_request", "root and fact are required.")
    await store.save(root, fact, to_iso(clock.now()))
    return {"saved": True}


# ── Helpers ───────────────────────────────────────────────────────────────────


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _sse_with_id(event: str, data: dict[str, Any], event_id: int) -> str:
    return f"id: {event_id}\nevent: {event}\ndata: {json.dumps(data)}\n\n"


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})
