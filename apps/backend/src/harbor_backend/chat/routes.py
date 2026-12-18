"""Chat routes for Ask, Edit, Agent, and Review."""

import json
from typing import Any, cast
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.catalog.loader import load_model_catalog
from harbor_backend.chat.checkpoints import CheckpointStore
from harbor_backend.chat.context_meter import (
    build_context_breakdown,
    total_tokens,
    trim_tool_output,
)
from harbor_backend.chat.rules import load_project_rules
from harbor_backend.chat.service import ChatError, apply_agent, revert_edit, start_chat
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.orchestration.graph import WorkflowError, build_model
from harbor_backend.providers.ai_provider_store import get_active_provider
from harbor_backend.routing.choose import RouterError, choose_model

router = APIRouter()


@router.post("/chat")
async def chat(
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
        provider, engine_url = _resolve_provider(settings)
        model = build_model(provider, engine_url, settings.allow_remote)
        routed = choose_model(
            str(payload.get("prompt") or ""),
            None,
            None,
            str(payload.get("modelId") or "") or None,
            load_model_catalog(),
            settings.hardware_profile,
            [],
        )
        rules = load_project_rules(root)
        # Context breakdown for the meter
        files_ctx = str(payload.get("filesContext") or "")
        history_msgs = list(payload.get("history") or [])
        tool_outputs = [trim_tool_output(str(t)) for t in (payload.get("toolOutputs") or [])]
        breakdown = build_context_breakdown(
            system="",
            rules=rules,
            files=files_ctx,
            history=history_msgs,
            tool_outputs=tool_outputs,
        )
        document = start_chat(
            root,
            str(payload.get("mode") or ""),
            str(payload.get("prompt") or ""),
            model,
            routed["modelId"],
            rules,
        )
    except (ChatError, WorkflowError, RouterError) as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    document["id"] = uuid4().hex
    document["root"] = str(root)
    document["prompt"] = str(payload.get("prompt") or "")
    document["contextBreakdown"] = breakdown
    document["contextTotal"] = total_tokens(breakdown)
    # Save checkpoint for edit turns
    if document.get("mode") == "edit" and document.get("changedFiles"):
        cp_store = CheckpointStore(request.app.state.services.database)
        now = to_iso(request.app.state.services.clock.now())
        files_for_cp = [
            {
                "path": cf["path"],
                "op": cf.get("op", "modified"),
                "original": (document.get("originals") or {}).get(cf["path"], ""),
                "updated": "",  # already written to disk
                "diff": document.get("diff", ""),
                "added": cf.get("added", 0),
                "removed": cf.get("removed", 0),
                "status": "pending",
            }
            for cf in document["changedFiles"]
        ]
        await cp_store.save(document["id"], str(root), files_for_cp, now)
        document["turnId"] = document["id"]
    await _save(request, document)
    return document


@router.post("/chat/{chat_id}/apply")
async def apply_chat(
    chat_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    document = await _load(request, chat_id)
    if document.get("mode") != "agent":
        raise _error(400, "invalid_request", "Only an agent turn is applied from this route.")
    if payload.get("approved") is not True:
        document["status"] = "rejected"
        document["wroteFiles"] = False
        await _save(request, document)
        return document
    root = DirectoryResolver().resolve_directory(str(document.get("root") or ""))
    written = apply_agent(root, list(document.get("pending") or []))
    document["status"] = "applied"
    document["wroteFiles"] = True
    document["written"] = written
    await _save(request, document)
    return document


@router.post("/chat/{chat_id}/revert")
async def revert_chat(
    chat_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    document = await _load(request, chat_id)
    if document.get("mode") != "edit":
        raise _error(400, "invalid_request", "Only an edit can be reverted.")
    root = DirectoryResolver().resolve_directory(str(document.get("root") or ""))
    restored = revert_edit(root, dict(document.get("originals") or {}))
    document["status"] = "reverted"
    document["restored"] = restored
    await _save(request, document)
    return document


async def _save(request: Request, document: dict[str, Any]) -> None:
    root_path = str(document.get("root") or "")
    await request.app.state.services.database.execute(
        """
        INSERT INTO chat_sessions (id, document, created_at, root_path) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET document = excluded.document, root_path = excluded.root_path
        """,
        (
            document["id"],
            json.dumps(document),
            to_iso(request.app.state.services.clock.now()),
            root_path,
        ),
    )


async def _load(request: Request, chat_id: str) -> dict[str, Any]:
    row = await request.app.state.services.database.fetchone(
        "SELECT document FROM chat_sessions WHERE id = ?",
        (chat_id,),
    )
    if row is None:
        raise _error(404, "not_found", "Unknown chat turn.")
    loaded = json.loads(str(row["document"]))
    if not isinstance(loaded, dict):
        raise _error(404, "not_found", "Unknown chat turn.")
    return cast(dict[str, Any], loaded)


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def _resolve_provider(settings: Any) -> tuple[str, str]:
    """Return (provider, engine_url) by checking ai-providers.json first.

    Priority:
    1. HARBOR_PROVIDER env var (if not 'none')
    2. First enabled provider in ai-providers.json
    3. Fall back to 'none' (will raise WorkflowError with a helpful message)

    Raises WorkflowError if local_only=True and a cloud provider is selected.
    """
    if settings.provider not in ("", "none"):
        provider = settings.provider
        if getattr(settings, "local_only", False) and provider.startswith("cloud:"):
            raise WorkflowError(
                "Local-only mode is enabled. Cloud providers are blocked. "
                "Set HARBOR_LOCAL_ONLY=0 to allow cloud calls."
            )
        return provider, settings.engine_url

    active = get_active_provider(settings.data_dir)
    if active is None:
        return "none", settings.engine_url

    kind = str(active.get("kind") or "")
    if kind == "ollama":
        return "ollama", str(active.get("baseUrl") or settings.engine_url)
    if kind == "llama.cpp":
        return "llama.cpp", str(active.get("baseUrl") or settings.engine_url)
    # Cloud provider — build_model handles 'cloud:<id>:<model>'
    if getattr(settings, "local_only", False):
        raise WorkflowError(
            "Local-only mode is enabled. Cloud providers are blocked. "
            "Set HARBOR_LOCAL_ONLY=0 to allow cloud calls."
        )
    provider_id = str(active.get("id") or "")
    model_id = str(active.get("defaultModel") or "")
    return f"cloud:{provider_id}:{model_id}", settings.engine_url


@router.get("/chat/context-settings")
async def get_context_settings(
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Return per-model context-length overrides stored in the DB."""
    rows = await request.app.state.services.database.fetchall(
        "SELECT model_id, num_ctx FROM context_settings ORDER BY model_id"
    )
    return {"settings": [{"modelId": r["model_id"], "numCtx": r["num_ctx"]} for r in rows]}


@router.put("/chat/context-settings/{model_id}")
async def put_context_setting(
    model_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Persist a num_ctx override for a model."""
    num_ctx = int(payload.get("numCtx") or 0)
    await request.app.state.services.database.execute(
        """
        INSERT INTO context_settings (model_id, num_ctx)
        VALUES (?, ?)
        ON CONFLICT(model_id) DO UPDATE SET num_ctx = excluded.num_ctx
        """,
        (model_id, num_ctx),
    )
    return {"modelId": model_id, "numCtx": num_ctx}
