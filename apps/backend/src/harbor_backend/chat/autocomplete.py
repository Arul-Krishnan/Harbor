"""Fill-in-the-middle autocomplete endpoint."""

from typing import Any

from fastapi import APIRouter, Depends, Request

from harbor_backend.auth import require_token
from harbor_backend.chat.routes import _resolve_provider
from harbor_backend.orchestration.graph import WorkflowError, build_model

router = APIRouter()

_FIM_SYSTEM = (
    "You are a code completion engine. "
    "Given prefix and suffix, output ONLY the inserted text with no explanation. "
    "Output nothing if no completion is needed."
)


@router.post("/autocomplete")
async def autocomplete(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    prefix = str(payload.get("prefix") or "")
    suffix = str(payload.get("suffix") or "")
    str(payload.get("language") or "")
    model_id = str(payload.get("modelId") or "")
    settings = request.app.state.services.settings
    try:
        model = build_model(*_resolve_provider(settings), settings.allow_remote)
        # Resolve autocomplete model: prefer qwen2.5-coder:1.5b if installed
        resolved_model_id = model_id
        if not resolved_model_id and hasattr(model, "base_url"):
            from harbor_backend.models.local_engines import read_engines
            from harbor_backend.providers.resolver import resolve_model

            engines = read_engines(settings.data_dir)
            base_url = engines.get("ollamaUrl") or "http://127.0.0.1:11434"
            try:
                resolved_model_id, _ = resolve_model(
                    "qwen2.5-coder:1.5b", "senior-developer", base_url
                )
            except Exception:
                resolved_model_id = ""
        prompt = f"<fim_prefix>{prefix}<fim_suffix>{suffix}<fim_middle>"
        result = model.generate(
            system=_FIM_SYSTEM,
            prompt=prompt,
            model_id=resolved_model_id,
        )
        text = result.text.strip()
        # Strip any accidental FIM tokens the model echoed back
        for tok in ("<fim_middle>", "<fim_prefix>", "<fim_suffix>", "<|endoftext|>"):
            text = text.replace(tok, "")
        return {"completion": text.strip()}
    except (WorkflowError, Exception) as exc:
        return {"completion": "", "error": str(exc)}
