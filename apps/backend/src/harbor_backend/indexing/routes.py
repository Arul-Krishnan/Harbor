"""Index and search routes. The model id comes from the catalog."""

import json
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver
from harbor_backend.indexing.embed import EmbeddingError, build_embedder, catalog_embedding_model
from harbor_backend.indexing.scan import CONTEXT_BUDGET_CHARS, scan_tree
from harbor_backend.indexing.search import hybrid_search

router = APIRouter()


@router.post("/index")
async def create_index(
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
        model_id = catalog_embedding_model(settings.hardware_profile)
        embedder = build_embedder(
            settings.embedder,
            settings.engine_url,
            model_id,
            settings.allow_remote,
        )
    except EmbeddingError as exc:
        raise _error(409, "no_embedder", str(exc)) from exc
    scan = scan_tree(root)
    rows: list[dict[str, Any]] = []
    for chunk in scan.chunks:
        vector = embedder.embed(chunk.text)
        rows.append(
            {
                "id": uuid4().hex,
                "path": chunk.path,
                "startLine": chunk.start_line,
                "endLine": chunk.end_line,
                "symbol": chunk.symbol,
                "text": chunk.text,
                "embedding": vector,
            }
        )
    scan_id = uuid4().hex
    summary = {
        "languages": scan.languages,
        "manifests": scan.manifests,
        "symbols": scan.symbols,
        "dependencies": scan.dependencies,
        "chunkCount": len(rows),
        "budgetChars": CONTEXT_BUDGET_CHARS,
        "modelId": model_id,
        "embedder": embedder.name,
    }
    database = request.app.state.services.database
    await database.execute(
        """
        INSERT INTO index_scans (id, root_path, model_id, embedder, summary_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            scan_id,
            str(root),
            model_id,
            embedder.name,
            json.dumps(summary),
            to_iso(request.app.state.services.clock.now()),
        ),
    )
    for row in rows:
        await database.execute(
            """
            INSERT INTO index_chunks (
                id, scan_id, path, start_line, end_line, symbol, text, embedding_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                row["id"],
                scan_id,
                row["path"],
                row["startLine"],
                row["endLine"],
                row["symbol"],
                row["text"],
                json.dumps(row["embedding"]),
            ),
        )
    return {"id": scan_id, **summary}


@router.post("/index/{scan_id}/search")
async def search_index(
    scan_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    database = request.app.state.services.database
    scan = await database.fetchone("SELECT * FROM index_scans WHERE id = ?", (scan_id,))
    if scan is None:
        raise _error(404, "not_found", "Unknown index.")
    stored = await database.fetchall(
        "SELECT * FROM index_chunks WHERE scan_id = ?",
        (scan_id,),
    )
    chunks = [_row(item) for item in stored]
    settings = request.app.state.services.settings
    model_id = str(scan["model_id"])
    try:
        embedder = build_embedder(
            settings.embedder,
            settings.engine_url,
            model_id,
            settings.allow_remote,
        )
        vector = embedder.embed(str(payload.get("query") or ""))
    except EmbeddingError as exc:
        raise _error(409, "no_embedder", str(exc)) from exc
    budget = int(payload.get("budgetChars") or CONTEXT_BUDGET_CHARS)
    budget = min(max(budget, 1), CONTEXT_BUDGET_CHARS)
    found = hybrid_search(chunks, str(payload.get("query") or ""), vector, budget)
    found["modelId"] = model_id
    found["embedder"] = embedder.name
    return found


def _row(item: Any) -> dict[str, Any]:
    return {
        "path": str(item["path"]),
        "startLine": int(item["start_line"]),
        "endLine": int(item["end_line"]),
        "symbol": str(item["symbol"]),
        "text": str(item["text"]),
        "embedding": json.loads(str(item["embedding_json"])),
    }


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})
