"""Scanner routes. Only this process inserts scanner rows."""

import json
from typing import Any, cast
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.scanners.runner import run_scanners, scanner_catalog

router = APIRouter()


@router.get("/scanners")
async def list_scanners(_: None = Depends(require_token)) -> dict[str, Any]:
    return {"scanners": scanner_catalog()}


@router.post("/scanners/run")
async def run(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    try:
        root = DirectoryResolver().resolve_directory(str(payload.get("root") or ""))
    except Exception as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    requested = payload.get("scanners")
    requested_items = cast(list[object], requested) if isinstance(requested, list) else None
    names = [str(item) for item in requested_items] if requested_items is not None else None
    raw_ack = payload.get("acknowledged")
    ack_items = cast(list[object], raw_ack) if isinstance(raw_ack, list) else []
    acknowledged = {str(item) for item in ack_items}
    settings = request.app.state.services.settings
    rows = run_scanners(root, settings.scanner_dir, names, acknowledged)
    database = request.app.state.services.database
    stamp = to_iso(request.app.state.services.clock.now())
    stored: list[dict[str, Any]] = []
    for row in rows:
        row["id"] = uuid4().hex
        await database.execute(
            "INSERT INTO scanner_results (id, root_path, document, created_at) VALUES (?, ?, ?, ?)",
            (row["id"], str(root), json.dumps(row), stamp),
        )
        stored.append(row)
    return {"results": stored}


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})
