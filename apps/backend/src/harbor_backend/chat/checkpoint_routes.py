"""Routes for AI change checkpoints and review."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.chat.checkpoints import (
    CheckpointStore,
    build_file_entry,
    remove_file,
    restore_file,
)
from harbor_backend.clock import to_iso
from harbor_backend.filesystem import DirectoryResolver

router = APIRouter()


def _store(request: Request) -> CheckpointStore:
    return CheckpointStore(request.app.state.services.database)


def _now(request: Request) -> str:
    return to_iso(request.app.state.services.clock.now())


def _error(status: int, code: str, msg: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": msg})


@router.get("/checkpoints")
async def list_checkpoints(
    request: Request,
    root: str = "",
    _: None = Depends(require_token),
) -> dict[str, Any]:
    store = _store(request)
    items = await store.list_for_root(root) if root else []
    return {"checkpoints": items}


@router.get("/checkpoints/{turn_id}")
async def get_checkpoint(
    turn_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    doc = await _store(request).load(turn_id)
    if doc is None:
        raise _error(404, "not_found", "Checkpoint not found.")
    return doc


@router.post("/checkpoints/{turn_id}/accept")
async def accept_turn(
    turn_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Accept all pending files in a turn."""
    store = _store(request)
    doc = await store.load(turn_id)
    if doc is None:
        raise _error(404, "not_found", "Checkpoint not found.")
    now = _now(request)
    root = Path(doc.get("root", ""))
    for f in doc.get("files", []):
        if f.get("status") == "pending":
            # Write the updated content to disk
            target = root / f["path"]
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(f.get("updated", ""), encoding="utf-8")
            f["status"] = "accepted"
            f["updatedAt"] = now
    await store.save(turn_id, str(root), doc.get("files", []), doc.get("createdAt", now))
    return doc


@router.post("/checkpoints/{turn_id}/revert")
async def revert_turn(
    turn_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Revert all accepted/pending files in a turn to their originals."""
    store = _store(request)
    doc = await store.load(turn_id)
    if doc is None:
        raise _error(404, "not_found", "Checkpoint not found.")
    now = _now(request)
    root = Path(doc.get("root", ""))
    for f in doc.get("files", []):
        if f.get("status") in ("pending", "accepted"):
            op = f.get("op", "modified")
            if op == "created":
                remove_file(root, f["path"])
            else:
                restore_file(root, f["path"], f.get("original", ""))
            f["status"] = "reverted"
            f["updatedAt"] = now
    await store.save(turn_id, str(root), doc.get("files", []), doc.get("createdAt", now))
    return doc


@router.post("/checkpoints/{turn_id}/reapply")
async def reapply_turn(
    turn_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Re-apply all reverted files in a turn."""
    store = _store(request)
    doc = await store.load(turn_id)
    if doc is None:
        raise _error(404, "not_found", "Checkpoint not found.")
    now = _now(request)
    root = Path(doc.get("root", ""))
    for f in doc.get("files", []):
        if f.get("status") == "reverted":
            target = root / f["path"]
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(f.get("updated", ""), encoding="utf-8")
            f["status"] = "accepted"
            f["updatedAt"] = now
    await store.save(turn_id, str(root), doc.get("files", []), doc.get("createdAt", now))
    return doc


@router.post("/checkpoints/{turn_id}/files/{file_path:path}/accept")
async def accept_file(
    turn_id: str,
    file_path: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    store = _store(request)
    doc = await store.load(turn_id)
    if doc is None:
        raise _error(404, "not_found", "Checkpoint not found.")
    now = _now(request)
    root = Path(doc.get("root", ""))
    for f in doc.get("files", []):
        if f.get("path") == file_path and f.get("status") == "pending":
            target = root / f["path"]
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(f.get("updated", ""), encoding="utf-8")
            f["status"] = "accepted"
            f["updatedAt"] = now
    await store.save(turn_id, str(root), doc.get("files", []), doc.get("createdAt", now))
    return doc


@router.post("/checkpoints/{turn_id}/files/{file_path:path}/revert")
async def revert_file(
    turn_id: str,
    file_path: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    store = _store(request)
    doc = await store.load(turn_id)
    if doc is None:
        raise _error(404, "not_found", "Checkpoint not found.")
    now = _now(request)
    root = Path(doc.get("root", ""))
    for f in doc.get("files", []):
        if f.get("path") == file_path and f.get("status") in ("pending", "accepted"):
            op = f.get("op", "modified")
            if op == "created":
                remove_file(root, f["path"])
            else:
                restore_file(root, f["path"], f.get("original", ""))
            f["status"] = "reverted"
            f["updatedAt"] = now
    await store.save(turn_id, str(root), doc.get("files", []), doc.get("createdAt", now))
    return doc
