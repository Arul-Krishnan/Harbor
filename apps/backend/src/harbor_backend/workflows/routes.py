"""Delivery-loop routes."""

import json
from typing import Any, cast
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.chat.service import ChatError, apply_agent
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.orchestration.graph import WorkflowError, build_model
from harbor_backend.reviews.service import role_model
from harbor_backend.workflows.loop import run_loop

router = APIRouter()


@router.post("/workflows/loop")
async def start_loop(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    try:
        root = DirectoryResolver().resolve_directory(str(payload.get("root") or ""))
    except Exception as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    settings = request.app.state.services.settings
    try:
        model = build_model(settings.provider, settings.engine_url, settings.allow_remote)
        profile = settings.hardware_profile

        def model_for(role: str) -> str:
            return role_model(profile, role)

    except (WorkflowError, ValueError, KeyError) as exc:
        raise _error(409, "no_provider", str(exc)) from exc
    document = run_loop(root, model, model_for, settings.scanner_dir)
    document["id"] = uuid4().hex
    document["root"] = str(root)
    await _save(request, document)
    return document


@router.post("/workflows/loop/{loop_id}/approve")
async def approve_loop(
    loop_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    document = await _load(request, loop_id)
    if payload.get("approved") is not True:
        document["status"] = "rejected"
        await _save(request, document)
        return document
    if document.get("status") != "waiting-for-user":
        raise _error(409, "workflow_failed", "The loop is not waiting for approval.")
    try:
        root = DirectoryResolver().resolve_directory(str(document.get("root") or ""))
        written = apply_agent(root, list(document.get("pending") or []))
    except ChatError as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    document["status"] = "approved"
    document["applied"] = True
    document["written"] = written
    await _save(request, document)
    return document


async def _save(request: Request, document: dict[str, Any]) -> None:
    await request.app.state.services.database.execute(
        """
        INSERT INTO delivery_loops (id, document, created_at) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET document = excluded.document
        """,
        (document["id"], json.dumps(document), to_iso(request.app.state.services.clock.now())),
    )


async def _load(request: Request, loop_id: str) -> dict[str, Any]:
    row = await request.app.state.services.database.fetchone(
        "SELECT document FROM delivery_loops WHERE id = ?",
        (loop_id,),
    )
    if row is None:
        raise _error(404, "not_found", "Unknown loop.")
    loaded = json.loads(str(row["document"]))
    if not isinstance(loaded, dict):
        raise _error(404, "not_found", "Unknown loop.")
    return cast(dict[str, Any], loaded)


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})
