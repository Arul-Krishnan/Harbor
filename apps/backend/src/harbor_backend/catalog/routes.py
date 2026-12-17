"""Read-only catalog routes. Downloads and inference are later phases."""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.catalog.loader import load_model_catalog, load_scanner_catalog
from harbor_backend.catalog.policy import (
    MODEL_POLICIES,
    SCANNER_POLICIES,
    split_models,
    split_scanners,
)
from harbor_backend.catalog.profile import must_swap, resolve_profile, startup_is_valid
from harbor_backend.catalog.schema import ModelRecommendation

router = APIRouter()


def _settings(request: Request) -> Any:
    return request.app.state.services.settings


@router.get("/catalog/models")
async def catalog_models(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    settings = _settings(request)
    if settings.model_policy not in MODEL_POLICIES:
        raise HTTPException(
            status_code=400,
            detail={"code": "invalid_request", "message": "Unknown model catalog policy."},
        )
    catalog = load_model_catalog()
    visible, blocked = split_models(catalog.models, settings.model_policy)
    visible_ids = {model.id for model in visible}
    recommendations = {
        role: _visible_recommendation(choice, visible_ids)
        for role, choice in catalog.recommendations.items()
    }
    profile_name = settings.hardware_profile or catalog.default_profile
    if profile_name not in catalog.profiles and profile_name not in {"low", "mid", "high"}:
        raise HTTPException(
            status_code=400,
            detail={"code": "invalid_request", "message": "Unknown hardware profile."},
        )
    if profile_name in catalog.profiles:
        startup_is_valid(catalog, profile_name)
    assignments = resolve_profile(catalog, profile_name)
    memory = catalog.profiles.get(profile_name)
    return {
        "policy": settings.model_policy,
        "defaultProfile": catalog.default_profile,
        "activeProfile": profile_name,
        "memory": None if memory is None else memory.model_dump(by_alias=True, mode="json"),
        "activeDefaults": {
            role: _assignment_payload(catalog, profile_name, item, visible_ids)
            for role, item in assignments.items()
        },
        "models": [model.model_dump(by_alias=True, mode="json") for model in visible],
        "blocked": blocked,
        "recommendations": recommendations,
    }


@router.get("/catalog/scanners")
async def catalog_scanners(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    settings = _settings(request)
    if settings.scanner_policy not in SCANNER_POLICIES:
        raise HTTPException(
            status_code=400,
            detail={"code": "invalid_request", "message": "Unknown scanner catalog policy."},
        )
    catalog = load_scanner_catalog()
    defaults, optional, flagged = split_scanners(catalog.scanners, settings.scanner_policy)
    return {
        "policy": settings.scanner_policy,
        "defaults": [item.model_dump(by_alias=True, mode="json") for item in defaults],
        "optional": [item.model_dump(by_alias=True, mode="json") for item in optional],
        "flagged": flagged,
    }


def _assignment_payload(
    catalog: Any,
    profile_name: str,
    item: Any,
    visible_ids: set[str],
) -> dict[str, Any]:
    model_id = item.model_id if item.model_id in visible_ids or item.model_id is None else None
    swap = False
    if profile_name in catalog.profiles and item.model_id is not None:
        swap = must_swap(catalog, profile_name, item.model_id)
    return {
        "modelId": model_id,
        "quantization": item.quantization,
        "weightBytes": item.weight_bytes,
        "message": item.message,
        "swapBeforeLoad": swap,
    }


def _visible_recommendation(
    choice: ModelRecommendation, visible_ids: set[str]
) -> dict[str, str | None]:
    return {
        "low": choice.low if choice.low in visible_ids else None,
        "mid": choice.mid if choice.mid in visible_ids else None,
        "high": choice.high if choice.high in visible_ids else None,
    }
