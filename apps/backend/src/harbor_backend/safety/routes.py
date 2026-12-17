"""Safety routes."""

from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.safety.policy import PolicyError, isolation, require_confirmation

router = APIRouter()

_LOCAL_ONLY_FILE = "local-only.flag"


@router.get("/safety")
async def safety(request: Request, _: None = Depends(require_token)) -> dict[str, Any]:
    data_dir: Path = request.app.state.services.settings.data_dir
    local_only = (data_dir / _LOCAL_ONLY_FILE).exists()
    result = isolation()
    result["localOnly"] = local_only
    return result


@router.post("/safety/local-only")
async def set_local_only(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Enable or disable local-only mode (persisted as a flag file)."""
    data_dir: Path = request.app.state.services.settings.data_dir
    flag = data_dir / _LOCAL_ONLY_FILE
    enabled = bool(payload.get("enabled"))
    if enabled:
        data_dir.mkdir(parents=True, exist_ok=True)
        flag.touch()
    else:
        flag.unlink(missing_ok=True)
    return {"localOnly": enabled, "message": "Restart Harbor for the change to take effect."}


@router.post("/safety/confirm")
async def confirm(payload: dict[str, Any], _: None = Depends(require_token)) -> dict[str, str]:
    try:
        require_confirmation(str(payload.get("action") or ""), payload.get("confirmed") is True)
    except PolicyError as exc:
        detail = {"code": "confirmation_required", "message": str(exc)}
        raise HTTPException(status_code=400, detail=detail) from exc
    return {"action": str(payload.get("action") or ""), "status": "confirmed"}
