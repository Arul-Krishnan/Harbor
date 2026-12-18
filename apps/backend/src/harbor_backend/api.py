"""HTTP and websocket routes for Phase 1."""

import asyncio
import logging
from datetime import UTC, datetime
from typing import Any, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response, WebSocket, WebSocketDisconnect

from harbor_backend.auth import require_token, tokens_match
from harbor_backend.clock import to_iso
from harbor_backend.errors import InvalidIdentifier
from harbor_backend.schemas import (
    HealthResponse,
    MetaResponse,
    NetworkRequiredFeature,
    ProjectBody,
)

logger = logging.getLogger(__name__)

router = APIRouter()

NETWORK_REQUIRED = [
    NetworkRequiredFeature(
        id="model-download",
        description=(
            "Downloading model weights needs a network. "
            "Harbor downloads only a catalog artifact URL."
        ),
        implemented=True,
    ),
    NetworkRequiredFeature(
        id="vulnerability-db-update",
        description=(
            "Refreshing scanner vulnerability data needs a network. "
            "Scanner updates are not part of this build."
        ),
        implemented=False,
    ),
]


def services(request: Request) -> Any:
    return request.app.state.services


def parse_project_id(project_id: str) -> str:
    try:
        return str(UUID(project_id))
    except ValueError as exc:
        raise InvalidIdentifier("Project id must be a UUID.") from exc


@router.get("/health", response_model=HealthResponse)
async def health(request: Request, _: None = Depends(require_token)) -> HealthResponse:
    runtime = services(request)
    database_ok = await runtime.database.ping()
    uptime = (datetime.now(UTC) - runtime.started_at).total_seconds()

    # Ollama reachability (non-blocking best-effort)
    ollama_info: dict[str, Any] = {"reachable": False, "modelsCount": 0}
    try:
        from harbor_backend.models.local_engines import read_engines
        from harbor_backend.providers.http import request_json

        engines = read_engines(runtime.settings.data_dir)
        base_url = engines.get("ollamaUrl") or "http://127.0.0.1:11434"
        tags = request_json("GET", f"{base_url.rstrip('/')}/api/tags", timeout=2)
        models = tags.get("models") or []
        ollama_info = {"reachable": True, "modelsCount": len(models)}
    except Exception:
        pass

    return HealthResponse.model_validate(
        {
            "status": "ok" if database_ok else "degraded",
            "version": runtime.version,
            "service": "harbor-backend",
            "phase": 1,
            "offlineCapable": True,
            "uptimeSeconds": uptime,
            "database": "ok" if database_ok else "error",
            "bindHost": runtime.settings.host,
            "ollama": ollama_info,
        }
    )


@router.get("/health/ping")
async def health_ping() -> dict[str, str]:
    """Unauthenticated liveness probe used by the status bar and preflight."""
    return {"status": "ok"}


@router.get("/meta", response_model=MetaResponse)
async def meta(request: Request, _: None = Depends(require_token)) -> MetaResponse:
    runtime = services(request)
    database_ok = await runtime.database.ping()
    return MetaResponse.model_validate(
        {
            "service": "harbor-backend",
            "version": runtime.version,
            "phase": 1,
            "dataDir": str(runtime.settings.data_dir),
            "database": "ok" if database_ok else "error",
            "offlineCapable": True,
            "networkRequired": NETWORK_REQUIRED,
        }
    )


@router.post("/log/renderer-error")
async def log_renderer_error(
    body: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Accept renderer crash reports and write them to the backend log."""
    message = str(body.get("message") or "")[:500]
    stack = str(body.get("stack") or "")[:4000]
    logger.error("[renderer] %s\n%s", message, stack)
    return {"logged": True}


@router.get("/diagnostics")
async def diagnostics(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    """Return structured diagnostics for the 'Copy diagnostics' button. No secrets."""
    import platform as _platform
    import sys

    runtime = services(request)
    database_ok = await runtime.database.ping()
    uptime = (datetime.now(UTC) - runtime.started_at).total_seconds()
    return {
        "version": runtime.version,
        "status": "ok" if database_ok else "degraded",
        "uptimeSeconds": round(uptime, 1),
        "database": "ok" if database_ok else "error",
        "provider": runtime.settings.provider,
        "hardwareProfile": runtime.settings.hardware_profile,
        "platform": _platform.system(),
        "pythonVersion": sys.version.split()[0],
        "dataDir": str(runtime.settings.data_dir),
    }


@router.get("/projects")
async def list_projects(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    projects = await services(request).projects.list_projects()
    return {"projects": projects}


@router.post("/projects")
async def open_project(
    body: ProjectBody,
    request: Request,
    response: Response,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    payload, created = await services(request).projects.open_project(body.root_path)
    response.status_code = 201 if created else 200
    logger.info("Opened project %s (%s)", payload["name"], payload["id"])
    return payload


@router.get("/projects/{project_id}")
async def get_project(
    project_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    return await services(request).projects.get_project(parse_project_id(project_id))


@router.post("/projects/{project_id}/touch")
async def touch_project(
    project_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    return await services(request).projects.touch_project(parse_project_id(project_id))


@router.delete("/projects/{project_id}", status_code=204)
async def delete_project(
    project_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> Response:
    await services(request).projects.remove_project(parse_project_id(project_id))
    return Response(status_code=204)


@router.websocket("/events")
async def events(websocket: WebSocket) -> None:
    runtime = websocket.app.state.services
    await websocket.accept()
    try:
        message = await asyncio.wait_for(
            websocket.receive_json(),
            timeout=runtime.settings.auth_timeout_seconds,
        )
    except TimeoutError:
        await websocket.close(code=4001)
        return
    except (WebSocketDisconnect, RuntimeError):
        return
    except Exception:
        await websocket.close(code=4002)
        return

    token = ""
    payload = cast(dict[str, object], message) if isinstance(message, dict) else {}
    if payload.get("type") == "auth":
        raw_token = payload.get("token")
        token = raw_token if isinstance(raw_token, str) else ""
    expected = runtime.settings.token or ""
    if not tokens_match(token, expected):
        await _send_quiet(
            websocket,
            {
                "type": "error",
                "payload": {"code": "unauthorized", "message": "Authentication failed."},
            },
        )
        await websocket.close(code=4001)
        return

    queue = await runtime.broker.subscribe()
    stop = asyncio.Event()

    async def drain() -> None:
        try:
            while True:
                incoming = await websocket.receive()
                if incoming.get("type") == "websocket.disconnect":
                    stop.set()
                    return
        except Exception:
            stop.set()

    drain_task = asyncio.create_task(drain())
    await _send_quiet(
        websocket,
        {
            "type": "hello",
            "payload": {
                "service": "harbor-backend",
                "version": runtime.version,
                "serverTime": to_iso(runtime.clock.now()),
            },
        },
    )
    try:
        while not stop.is_set():
            try:
                event = await asyncio.wait_for(
                    queue.get(), timeout=runtime.settings.heartbeat_seconds
                )
            except TimeoutError:
                if stop.is_set():
                    break
                event = {
                    "type": "heartbeat",
                    "payload": {"serverTime": to_iso(runtime.clock.now())},
                }
            sent = await _send_quiet(websocket, event)
            if not sent:
                break
    finally:
        stop.set()
        drain_task.cancel()
        await runtime.broker.unsubscribe(queue)


async def _send_quiet(websocket: WebSocket, payload: dict[str, Any]) -> bool:
    try:
        await websocket.send_json(payload)
        return True
    except Exception:
        return False
