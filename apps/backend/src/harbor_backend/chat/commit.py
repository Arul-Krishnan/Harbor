"""AI-generated commit message from a git diff."""

from typing import Any

from fastapi import APIRouter, Depends, Request

from harbor_backend.auth import require_token
from harbor_backend.chat.routes import _resolve_provider
from harbor_backend.orchestration.graph import WorkflowError, build_model
from harbor_backend.providers.json_text import parse_model_json

router = APIRouter()

_SYSTEM = (
    "You are a commit message writer. "
    "Given a unified diff, reply with a single JSON object: "
    '{"subject": "<50-char imperative subject>", "body": "<optional detail>"}. '
    "No markdown fences."
)


@router.post("/git/commit-message")
async def commit_message(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    diff = str(payload.get("diff") or "")
    if not diff.strip():
        return {"subject": "", "body": ""}
    settings = request.app.state.services.settings
    try:
        model = build_model(*_resolve_provider(settings), settings.allow_remote)
        result = model.generate(
            system=_SYSTEM,
            prompt=diff[:6000],
            model_id="qwen3:4b",
        )
        parsed = parse_model_json(result.text)
        return {
            "subject": str(parsed.get("subject") or "")[:72],
            "body": str(parsed.get("body") or ""),
        }
    except (WorkflowError, Exception) as exc:
        return {"subject": "", "body": "", "error": str(exc)}
