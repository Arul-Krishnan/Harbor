"""Usage, architecture, and model routing."""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.catalog.loader import load_model_catalog
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.indexing.scan import scan_tree
from harbor_backend.routing.choose import RouterError, choose_model

router = APIRouter()


@router.post("/models/route")
async def route_model(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, str]:
    settings = request.app.state.services.settings
    rows = await request.app.state.services.database.fetchall(
        "SELECT scope, role, model_id, quantization, mode FROM model_assignments"
    )
    assignments = [
        {"scope": str(row["scope"]), "role": str(row["role"]), "modelId": str(row["model_id"])}
        for row in rows
    ]
    try:
        return choose_model(
            str(payload.get("task") or ""),
            str(payload.get("role") or "") or None,
            str(payload.get("project") or "") or None,
            str(payload.get("modelId") or "") or None,
            load_model_catalog(),
            settings.hardware_profile,
            assignments,
        )
    except RouterError as exc:
        detail = {"code": "invalid_request", "message": str(exc)}
        raise HTTPException(status_code=400, detail=detail) from exc


@router.get("/usage")
async def usage(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    database = request.app.state.services.database
    rows = await database.fetchall(
        "SELECT prompt_tokens, completion_tokens, runtime_ms FROM workflow_tasks"
    )
    session = request.app.state.services.engine
    memory = None
    if session.engine is not None:
        try:
            memory = session.engine.health().get("memory")
        except Exception:
            memory = None
    return {
        "promptTokens": sum(int(row["prompt_tokens"]) for row in rows),
        "completionTokens": sum(int(row["completion_tokens"]) for row in rows),
        "runtimeMs": sum(int(row["runtime_ms"]) for row in rows),
        "modelId": session.model_id,
        "loadMs": session.last_load_ms,
        "memory": memory,
        "message": (
            "Reported by the local engine."
            if memory
            else "No engine has reported live RAM or VRAM. Totals are local workflow rows."
        ),
    }


@router.post("/architecture")
async def architecture(
    payload: dict[str, Any],
    _: None = Depends(require_token),
) -> dict[str, Any]:
    try:
        folder = DirectoryResolver().resolve_directory(str(payload.get("root") or ""))
    except Exception as exc:
        detail = {"code": "invalid_request", "message": str(exc)}
        raise HTTPException(status_code=400, detail=detail) from exc
    scan = scan_tree(folder)
    return {
        "languages": scan.languages,
        "manifests": scan.manifests,
        "symbols": [{"name": item["name"], "path": item["path"]} for item in scan.symbols[:40]],
        "dependencies": scan.dependencies,
    }
