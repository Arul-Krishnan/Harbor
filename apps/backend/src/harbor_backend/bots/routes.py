"""Bot CRUD routes + test panel."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response

from harbor_backend.auth import require_token
from harbor_backend.bots.schema import BotDefinition
from harbor_backend.bots.store import BotStore
from harbor_backend.filesystem import DirectoryResolver

router = APIRouter()


def _store(request: Request) -> BotStore:
    return BotStore(request.app.state.services.database)


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


# ── Import (must be registered BEFORE /{bot_id} to avoid route shadowing) ────


@router.post("/bots/import")
async def import_bot(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    raw = payload.get("bot")
    if not isinstance(raw, dict):
        raise _err(400, "invalid_request", "Payload must contain a 'bot' object.")
    try:
        bot = BotDefinition.model_validate(raw)
    except Exception as exc:
        raise _err(400, "invalid_request", str(exc)) from exc
    await _store(request).upsert(bot)
    return bot.model_dump(by_alias=True)


# ── List ──────────────────────────────────────────────────────────────────────


@router.get("/bots")
async def list_bots(
    request: Request,
    root: str = "",
    _: None = Depends(require_token),
) -> dict[str, Any]:
    store = _store(request)
    valid, errors = await store.list_bots()
    result = [b.model_dump(by_alias=True) for b in valid]
    # Merge project-scoped bots
    if root:
        try:
            resolved = DirectoryResolver().resolve_directory(root)
            proj_valid, proj_errors = store.load_project_bots(resolved)
            errors.extend(proj_errors)
            ids = {b["id"] for b in result}
            for pb in proj_valid:
                d = pb.model_dump(by_alias=True)
                if d["id"] not in ids:
                    result.append(d)
                else:
                    result = [d if b["id"] == d["id"] else b for b in result]
        except Exception:
            pass
    # Serialize with ensure_ascii=True to avoid Windows surrogate-pair issues
    # with emoji in bot icons, then return as a plain Response.
    payload = {"bots": result, "errors": errors}
    body = json.dumps(payload, ensure_ascii=True).encode("ascii")
    return Response(content=body, media_type="application/json")


# ── Get ───────────────────────────────────────────────────────────────────────


@router.get("/bots/{bot_id}")
async def get_bot(
    bot_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    bot = await _store(request).get(bot_id)
    if bot is None:
        raise _err(404, "not_found", f"Bot '{bot_id}' not found.")
    return bot.model_dump(by_alias=True)


# ── Upsert ────────────────────────────────────────────────────────────────────


@router.put("/bots/{bot_id}")
async def upsert_bot(
    bot_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    payload["id"] = bot_id
    try:
        bot = BotDefinition.model_validate(payload)
    except Exception as exc:
        raise _err(400, "invalid_request", str(exc)) from exc
    store = _store(request)
    # If scope=project, also write YAML atomically
    if bot.scope == "project":
        root_str = str(payload.get("root") or "")
        if root_str:
            try:
                resolved = DirectoryResolver().resolve_directory(root_str)
                store.save_project_bot(resolved, bot)
            except Exception:
                pass
    await store.upsert(bot)
    return bot.model_dump(by_alias=True)


# ── Delete ────────────────────────────────────────────────────────────────────


@router.delete("/bots/{bot_id}")
async def delete_bot(
    bot_id: str,
    request: Request,
    root: str = "",
    _: None = Depends(require_token),
) -> dict[str, Any]:
    store = _store(request)
    if root:
        try:
            resolved = DirectoryResolver().resolve_directory(root)
            store.delete_project_bot(resolved, bot_id)
        except Exception:
            pass
    await store.delete(bot_id)
    return {"deleted": bot_id}


# ── Duplicate ─────────────────────────────────────────────────────────────────


@router.post("/bots/{bot_id}/duplicate")
async def duplicate_bot(
    bot_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    new_id = str(payload.get("newId") or "")
    new_name = str(payload.get("newName") or "")
    if not new_id or not new_name:
        raise _err(400, "invalid_request", "newId and newName are required.")
    copy = await _store(request).duplicate(bot_id, new_id, new_name)
    if copy is None:
        raise _err(404, "not_found", f"Bot '{bot_id}' not found.")
    return copy.model_dump(by_alias=True)


# ── Export ────────────────────────────────────────────────────────────────────


@router.get("/bots/{bot_id}/export")
async def export_bot(
    bot_id: str,
    fmt: str = "json",
    request: Request = ...,  # type: ignore[assignment]
    _: None = Depends(require_token),
) -> Response:
    bot = await _store(request).get(bot_id)
    if bot is None:
        raise _err(404, "not_found", f"Bot '{bot_id}' not found.")
    data = bot.model_dump(by_alias=True)
    if fmt == "yaml":
        try:
            import yaml  # type: ignore[import-untyped]

            body = yaml.dump(data, allow_unicode=True, sort_keys=False)
            media = "application/yaml"
        except ImportError:
            body = json.dumps(data, indent=2, ensure_ascii=False)
            media = "application/json"
    else:
        body = json.dumps(data, indent=2, ensure_ascii=False)
        media = "application/json"
    return Response(content=body, media_type=media)


# ── Test panel ────────────────────────────────────────────────────────────────


@router.post("/bots/{bot_id}/test")
async def test_bot(
    bot_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Run a bot on a sample prompt and return tokens, cost estimate, and tool calls."""
    bot = await _store(request).get(bot_id)
    if bot is None:
        raise _err(404, "not_found", f"Bot '{bot_id}' not found.")

    prompt = str(payload.get("prompt") or "Hello, what can you do?")
    root_str = str(payload.get("root") or "")

    settings = request.app.state.services.settings
    from harbor_backend.chat.routes import _resolve_provider
    from harbor_backend.orchestration.graph import WorkflowError, build_model

    try:
        provider, engine_url = _resolve_provider(settings)
        model = build_model(provider, engine_url, settings.allow_remote)
    except WorkflowError as exc:
        raise _err(409, "no_provider", str(exc)) from exc

    system = _expand_variables(bot.system_prompt, root_str, prompt)
    model_id = bot.model_chain.primary or ""
    try:
        result = model.generate(system=system, prompt=prompt, model_id=model_id)
        from harbor_backend.providers.json_text import parse_model_json

        parsed = parse_model_json(result.text) or {}
        tool_calls: list[dict[str, Any]] = []
        if "tool" in parsed:
            tool_calls.append({"name": parsed["tool"], "args": parsed.get("args", {})})
        cost_usd = (result.prompt_tokens * 5 + result.completion_tokens * 15) / 1_000_000
        return {
            "answer": result.text[:2000],
            "promptTokens": result.prompt_tokens,
            "completionTokens": result.completion_tokens,
            "costUsd": round(cost_usd, 6),
            "toolCalls": tool_calls,
            "modelId": model_id or settings.provider,
        }
    except Exception as exc:
        raise _err(500, "test_failed", str(exc)) from exc


def _expand_variables(template: str, root: str, selection: str) -> str:
    project = Path(root).name if root else "project"
    return (
        template.replace("{{project}}", project)
        .replace("{{selection}}", selection[:500])
        .replace("{{rules}}", "")
    )
