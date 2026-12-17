"""Review route. Findings from agents stay labeled as agent findings."""

import json
from typing import Any, cast

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.indexing.embed import EmbeddingError, build_embedder, catalog_embedding_model
from harbor_backend.orchestration.graph import WorkflowError, build_model
from harbor_backend.reviews.service import review_tree

router = APIRouter()


@router.post("/reviews")
async def create_review(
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
        model = build_model(settings.provider, settings.engine_url, settings.allow_remote)
        embedding_model = catalog_embedding_model(settings.hardware_profile)
        embedder = build_embedder(
            settings.embedder,
            settings.engine_url,
            embedding_model,
            settings.allow_remote,
        )
    except (WorkflowError, EmbeddingError) as exc:
        raise _error(409, "no_provider", str(exc)) from exc
    raw_rows = payload.get("scannerRows")
    rows = cast(list[dict[str, Any]], raw_rows) if isinstance(raw_rows, list) else []
    result = review_tree(root, model, embedder, settings.hardware_profile, rows)
    database = request.app.state.services.database
    stamp = to_iso(request.app.state.services.clock.now())
    for finding in result["findings"]:
        await database.execute(
            "INSERT INTO findings (id, document, created_at) VALUES (?, ?, ?)",
            (finding["id"], json.dumps(finding), stamp),
        )
    return {
        "contextChars": result["contextChars"],
        "budgetChars": 6000,
        "findings": result["findings"],
    }


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})
