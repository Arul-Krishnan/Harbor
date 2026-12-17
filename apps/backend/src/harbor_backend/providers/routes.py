"""AI provider configuration and connection-test routes."""

from __future__ import annotations

import os
import sys
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from harbor_backend.auth import require_token
from harbor_backend.models.local_engines import ollama_status, read_engines
from harbor_backend.providers.ai_provider_store import (
    PROVIDER_CATALOG,
    delete_provider,
    read_providers,
    write_provider,
)
from harbor_backend.providers.cloud_providers import (
    CloudProviderError,
    anthropic_health,
    anthropic_list_models,
    cohere_health,
    cohere_list_models,
    gemini_health,
    gemini_list_models,
    openai_health,
    openai_list_models,
)

router = APIRouter()


def _data_dir(request: Request) -> Any:
    return request.app.state.services.settings.data_dir


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


# ── catalog ───────────────────────────────────────────────────────────────────


@router.get("/ai-providers/catalog")
async def get_catalog(_: None = Depends(require_token)) -> dict[str, Any]:
    """Return the static provider catalog (no keys)."""
    safe = []
    for p in PROVIDER_CATALOG:
        entry = {k: v for k, v in p.items() if k != "apiKey"}
        safe.append(entry)
    return {"providers": safe}


# ── saved configs ─────────────────────────────────────────────────────────────


@router.get("/ai-providers")
async def list_providers(
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    providers = read_providers(_data_dir(request))
    # Strip raw keys from the response — only expose whether a key is saved
    safe = []
    for p in providers:
        entry = {k: v for k, v in p.items() if k != "apiKey"}
        entry["hasKey"] = bool(p.get("apiKey"))
        safe.append(entry)
    return {"providers": safe}


class ProviderPatch(BaseModel):
    enabled: bool | None = None
    api_key: str | None = None
    base_url: str | None = None
    default_model: str | None = None
    custom_models: list[str] | None = None
    label: str | None = None
    kind: str | None = None

    model_config = {"populate_by_name": True}


@router.put("/ai-providers/{provider_id}")
async def upsert_provider(
    provider_id: str,
    body: ProviderPatch,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    patch: dict[str, Any] = {}
    if body.enabled is not None:
        patch["enabled"] = body.enabled
    if body.api_key is not None:
        key = body.api_key.strip()
        if key:
            patch["apiKey"] = key
        else:
            patch["apiKey"] = ""
    if body.base_url is not None:
        patch["baseUrl"] = body.base_url.strip()
    if body.default_model is not None:
        patch["defaultModel"] = body.default_model.strip()
    if body.custom_models is not None:
        patch["customModels"] = body.custom_models
    if body.label is not None:
        patch["label"] = body.label.strip()
    if body.kind is not None:
        patch["kind"] = body.kind.strip()

    saved = write_provider(_data_dir(request), provider_id, patch)
    result = {k: v for k, v in saved.items() if k != "apiKey"}
    result["hasKey"] = bool(saved.get("apiKey"))
    return result


@router.delete("/ai-providers/{provider_id}", status_code=204)
async def remove_provider(
    provider_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> None:
    delete_provider(_data_dir(request), provider_id)


# ── connection test ───────────────────────────────────────────────────────────


class TestBody(BaseModel):
    provider_id: str
    kind: str
    base_url: str = ""
    api_key: str = ""
    model: str = ""


@router.post("/ai-providers/test")
async def test_provider(
    body: TestBody,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    # If no key in body, try to load from saved config
    api_key = body.api_key.strip()
    if not api_key and body.kind != "ollama":
        saved = read_providers(_data_dir(request))
        for p in saved:
            if p.get("id") == body.provider_id:
                api_key = str(p.get("apiKey") or "")
                break

    try:
        if body.kind == "ollama":
            engines = read_engines(_data_dir(request))
            base = body.base_url.strip() or engines.get("ollamaUrl", "http://127.0.0.1:11434")
            status = ollama_status(sys.platform, dict(os.environ), base)
            return {
                "ok": status["running"],
                "detail": (
                    f"Ollama {status.get('version', '')} — {len(status.get('models', []))} models"
                ),
                "models": [m["name"] for m in status.get("models", [])],
            }

        if not api_key:
            return {"ok": False, "detail": "No API key configured.", "models": []}

        if body.kind == "anthropic":
            result = anthropic_health(api_key)
        elif body.kind == "gemini":
            result = gemini_health(api_key)
        elif body.kind == "cohere":
            result = cohere_health(api_key)
        else:
            # openai-compat
            base = body.base_url.strip() or "https://api.openai.com/v1"
            result = openai_health(base, api_key)

        return result

    except CloudProviderError as exc:
        return {"ok": False, "detail": str(exc), "models": []}
    except Exception as exc:
        return {"ok": False, "detail": str(exc), "models": []}


# ── model listing ─────────────────────────────────────────────────────────────


class ListModelsBody(BaseModel):
    provider_id: str
    kind: str
    base_url: str = ""
    api_key: str = ""


@router.post("/ai-providers/models")
async def list_provider_models(
    body: ListModelsBody,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    api_key = body.api_key.strip()
    if not api_key and body.kind != "ollama":
        saved = read_providers(_data_dir(request))
        for p in saved:
            if p.get("id") == body.provider_id:
                api_key = str(p.get("apiKey") or "")
                break

    try:
        if body.kind == "ollama":
            engines = read_engines(_data_dir(request))
            base = body.base_url.strip() or engines.get("ollamaUrl", "http://127.0.0.1:11434")
            status = ollama_status(sys.platform, dict(os.environ), base)
            models = [m["name"] for m in status.get("models", [])]
            return {"models": models}

        if not api_key:
            return {"models": []}

        if body.kind == "anthropic":
            models = anthropic_list_models(api_key)
        elif body.kind == "gemini":
            models = gemini_list_models(api_key)
        elif body.kind == "cohere":
            models = cohere_list_models(api_key)
        else:
            base = body.base_url.strip() or "https://api.openai.com/v1"
            models = openai_list_models(base, api_key)

        return {"models": models}

    except CloudProviderError as exc:
        raise _err(400, "provider_error", str(exc)) from exc


# ── Ollama auto-detect ────────────────────────────────────────────────────────


@router.get("/ai-providers/ollama/status")
async def ollama_provider_status(
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    engines = read_engines(_data_dir(request))
    base = engines.get("ollamaUrl", "http://127.0.0.1:11434")
    status = ollama_status(sys.platform, dict(os.environ), base)
    return {
        "running": status["running"],
        "version": status.get("version", ""),
        "models": [m["name"] for m in status.get("models", [])],
        "binary": status.get("binary"),
        "guidance": status.get("guidance", ""),
        "installUrl": status.get("installUrl", "https://ollama.com/download"),
        "baseUrl": base,
    }
