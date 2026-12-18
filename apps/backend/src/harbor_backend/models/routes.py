"""Model download and assignment routes. Every download is a labeled network step."""

import os
import sys
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from harbor_backend.auth import require_token
from harbor_backend.catalog.loader import load_model_catalog
from harbor_backend.catalog.policy import split_models
from harbor_backend.models.downloads import DownloadError, DownloadManager
from harbor_backend.models.local_engines import (
    EngineConfigError,
    ollama_status,
    probe_engine,
    pulls_for,
    read_engines,
    start_ollama,
    tier_for_ram,
    total_ram_bytes,
    write_engines,
)

router = APIRouter()


class DownloadBody(BaseModel):
    model_id: str = Field(alias="modelId")
    quantization: str

    model_config = {"populate_by_name": True}


class AssignmentBody(BaseModel):
    scope: str = "default"
    role: str
    model_id: str = Field(alias="modelId")
    quantization: str
    mode: str = "fixed"

    model_config = {"populate_by_name": True}


def manager(request: Request) -> DownloadManager:
    return request.app.state.services.downloads


@router.get("/models/context")
async def model_context_info(
    request: Request,
    tag: str = "",
    num_ctx: int = 0,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Return context-window metadata for a given Ollama tag."""
    from harbor_backend.models.local_engines import read_engines
    from harbor_backend.providers.engines import context_info, ollama_tag

    engines = read_engines(request.app.state.services.settings.data_dir)
    base_url = engines.get("ollamaUrl") or "http://127.0.0.1:11434"
    resolved_tag = tag or ollama_tag(request.app.state.services.settings.engine_url)
    info = context_info(base_url, resolved_tag, num_ctx if num_ctx > 0 else None)
    return info


@router.get("/models/runtime")
async def model_runtime(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    session = request.app.state.services.engine
    memory = None
    if session.engine is not None:
        try:
            memory = session.engine.health().get("memory")
        except Exception:
            memory = None
    loaded = session.model_id
    return {
        "engine": None if session.engine is None else session.engine.engine,
        "modelId": loaded,
        "memory": memory,
        "message": (
            "Reported by the local engine."
            if memory
            else "No engine has reported live RAM or VRAM. Catalog sizes are estimates."
        ),
    }


@router.get("/models/downloads")
async def list_downloads(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    jobs = manager(request).jobs.values()
    return {"downloads": [_job(job) for job in jobs], "installed": manager(request).installed()}


@router.post("/models/downloads")
async def start_download(
    body: DownloadBody,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    model = _visible_model(request, body.model_id)
    try:
        job = manager(request).start(model, body.quantization)
    except DownloadError as exc:
        raise _error(404, "not_found", str(exc)) from exc
    return _job(job)


@router.post("/models/downloads/{job_id}/pause")
async def pause_download(
    job_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    return _act(manager(request).pause, job_id)


@router.post("/models/downloads/{job_id}/resume")
async def resume_download(
    job_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    return _act(manager(request).resume, job_id)


@router.delete("/models/installed/{model_id}/{quantization}")
async def delete_installed(
    model_id: str,
    quantization: str,
    request: Request,
    confirmed: bool = False,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    try:
        manager(request).delete_installed(model_id, quantization, confirmed)
    except DownloadError as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    return {"deleted": confirmed}


@router.get("/models/assignments")
async def list_assignments(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    rows = await request.app.state.services.database.fetchall(
        """
        SELECT scope, role, model_id, quantization, mode
        FROM model_assignments
        ORDER BY scope, role
        """
    )
    return {
        "assignments": [
            {
                "scope": row["scope"],
                "role": row["role"],
                "modelId": row["model_id"],
                "quantization": row["quantization"],
                "mode": row["mode"],
            }
            for row in rows
        ]
    }


@router.put("/models/assignments")
async def put_assignment(
    body: AssignmentBody,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    _visible_model(request, body.model_id)
    if body.mode not in {"fixed", "routing", "fallback-chain"}:
        raise _error(400, "invalid_request", "Unknown assignment mode.")
    await request.app.state.services.database.execute(
        """
        INSERT INTO model_assignments (scope, role, model_id, quantization, mode)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(scope, role) DO UPDATE SET
            model_id = excluded.model_id,
            quantization = excluded.quantization,
            mode = excluded.mode
        """,
        (body.scope, body.role, body.model_id, body.quantization, body.mode),
    )
    return {"saved": True}


class EngineBody(BaseModel):
    ollama_url: str | None = Field(default=None, alias="ollamaUrl")
    llama_cpp_url: str | None = Field(default=None, alias="llamaCppUrl")
    llama_cpp_server: str | None = Field(default=None, alias="llamaCppServer")
    vllm_url: str | None = Field(default=None, alias="vllmUrl")

    model_config = {"populate_by_name": True}


class EngineTestBody(BaseModel):
    engine: str


class TagBody(BaseModel):
    tag: str


def _data_dir(request: Request) -> Any:
    return request.app.state.services.settings.data_dir


@router.get("/models/machine")
async def machine_profile(_: None = Depends(require_token)) -> dict[str, Any]:
    ram = total_ram_bytes()
    return {"ramBytes": ram, "tier": tier_for_ram(ram)}


@router.get("/models/engines")
async def get_engines(request: Request, _: None = Depends(require_token)) -> dict[str, str]:
    return read_engines(_data_dir(request))


@router.put("/models/engines")
async def put_engines(
    body: EngineBody,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, str]:
    try:
        return write_engines(_data_dir(request), body.model_dump(by_alias=True))
    except Exception as exc:
        raise _error(400, "invalid_request", str(exc)) from exc


@router.post("/models/engines/test")
async def test_engine(
    body: EngineTestBody,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    return probe_engine(body.engine, read_engines(_data_dir(request)))


@router.get("/models/ollama")
async def ollama(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    engines = read_engines(_data_dir(request))
    status = ollama_status(sys.platform, dict(os.environ), engines["ollamaUrl"])
    status["pulls"] = [_pull(job) for job in pulls_for(_data_dir(request)).jobs.values()]
    return status


@router.post("/models/ollama/start")
async def ollama_start(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    try:
        return start_ollama(sys.platform, dict(os.environ))
    except EngineConfigError as exc:
        raise _error(404, "not_found", str(exc)) from exc


@router.post("/models/ollama/pull")
async def ollama_pull(
    body: TagBody,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    engines = read_engines(_data_dir(request))
    try:
        job = pulls_for(_data_dir(request)).start(engines["ollamaUrl"], body.tag)
    except EngineConfigError as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    return _pull(job)


@router.post("/models/ollama/delete")
async def ollama_delete(
    body: TagBody,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    engines = read_engines(_data_dir(request))
    try:
        pulls_for(_data_dir(request)).delete(engines["ollamaUrl"], body.tag)
    except Exception as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    return {"deleted": True}


def _visible_model(request: Request, model_id: str) -> Any:
    settings = request.app.state.services.settings
    catalog = load_model_catalog()
    visible, _blocked = split_models(catalog.models, settings.model_policy)
    for model in visible:
        if model.id == model_id:
            return model
    raise HTTPException(
        status_code=404,
        detail={"code": "not_found", "message": "That model is not in the open-source catalog."},
    )


def _act(method: Any, job_id: str) -> dict[str, Any]:
    try:
        return _job(method(job_id))
    except DownloadError as exc:
        raise _error(404, "not_found", str(exc)) from exc


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def _pull(job: Any) -> dict[str, Any]:
    return {
        "id": job.id,
        "tag": job.tag,
        "received": job.received,
        "total": job.total,
        "state": job.state,
        "message": job.message,
    }


def _job(job: Any) -> dict[str, Any]:
    return {
        "id": job.id,
        "modelId": job.model_id,
        "quantization": job.quantization,
        "received": job.received,
        "total": job.total,
        "state": job.state,
        "message": job.message,
    }
