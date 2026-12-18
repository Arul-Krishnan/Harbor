"""Test and RCA routes. Commands stay on the allowlist."""

import json
from typing import Any, cast
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.chat.routes import _resolve_provider  # pyright: ignore[reportPrivateUsage]
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.orchestration.graph import WorkflowError, build_model
from harbor_backend.providers.json_text import parse_model_json
from harbor_backend.reviews.service import role_model
from harbor_backend.testing.rca import explain_failure
from harbor_backend.testing.sandbox import run_tests

router = APIRouter()

_GENERATE_TESTS_SYSTEM = (
    "You are a test engineer. Given source code, generate thorough unit tests. "
    'Reply with one JSON object: {"tests": "<full test file content>", "filename": "<suggested filename>"}. '
    "Use the project's existing test framework. Cover happy paths, edge cases, and error conditions."
)


@router.post("/tests/generate")
async def generate_tests(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Generate unit tests for a file or selection."""
    code = str(payload.get("code") or "")
    filename = str(payload.get("filename") or "")
    language = str(payload.get("language") or "")
    if not code.strip():
        raise _error(400, "invalid_request", "code is required.")
    settings = request.app.state.services.settings
    try:
        provider, engine_url = _resolve_provider(settings)
        model = build_model(provider, engine_url, settings.allow_remote)
    except WorkflowError as exc:
        raise _error(409, "no_provider", str(exc)) from exc
    prompt = json.dumps({"filename": filename, "language": language, "code": code[:4000]})
    try:
        result = model.generate(system=_GENERATE_TESTS_SYSTEM, prompt=prompt, model_id="")
        parsed = parse_model_json(result.text) or {}
        tests_content = str(parsed.get("tests") or result.text)
        suggested_filename = str(
            parsed.get("filename") or f"test_{filename}" if filename else "test_generated.py"
        )
        return {
            "tests": tests_content,
            "filename": suggested_filename,
            "promptTokens": result.prompt_tokens,
            "completionTokens": result.completion_tokens,
        }
    except Exception as exc:
        raise _error(500, "generation_failed", str(exc)) from exc


@router.post("/tests/run")
async def run(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    try:
        root = DirectoryResolver().resolve_directory(str(payload.get("root") or ""))
        result = run_tests(root, str(payload.get("tool") or "pytest"))
    except ValueError as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    except Exception as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    result["id"] = uuid4().hex
    await request.app.state.services.database.execute(
        "INSERT INTO test_runs (id, document, created_at) VALUES (?, ?, ?)",
        (
            result["id"],
            json.dumps(result),
            to_iso(request.app.state.services.clock.now()),
        ),
    )
    return result


@router.post("/rca")
async def rca(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    settings = request.app.state.services.settings
    try:
        model = build_model(settings.provider, settings.engine_url, settings.allow_remote)
        model_id = role_model(settings.hardware_profile, "rca")
    except (WorkflowError, ValueError, KeyError) as exc:
        raise _error(409, "no_provider", str(exc)) from exc
    raw_ids = payload.get("findingIds")
    identifiers = cast(list[object], raw_ids) if isinstance(raw_ids, list) else []
    finding_ids = [str(item) for item in identifiers]
    explained = explain_failure(
        model,
        model_id,
        str(payload.get("test") or ""),
        finding_ids,
    )
    cited = str(payload.get("test") or "")
    same_test = explained["test"] == cited
    same_ids = set(explained["findingIds"]) == set(finding_ids)
    if not same_test or not same_ids:
        raise _error(400, "invalid_request", "RCA did not cite the failing test and findings.")
    return explained


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})
