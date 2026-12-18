"""Chat session history: list, search, and delete — scoped to a project root."""

from typing import Any

from fastapi import APIRouter, Depends, Request

from harbor_backend.auth import require_token

router = APIRouter()


def _row_root(row: Any) -> str:
    try:
        v = row["root_path"]
        return str(v) if v is not None else ""
    except Exception:
        return ""


@router.get("/chat/sessions")
async def list_sessions(
    request: Request,
    q: str = "",
    root: str = "",
    limit: int = 50,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    db = request.app.state.services.database
    if root and q:
        rows = await db.fetchall(
            "SELECT id, document, created_at, root_path FROM chat_sessions "
            "WHERE root_path = ? AND document LIKE ? ORDER BY created_at DESC LIMIT ?",
            (root, f"%{q}%", limit),
        )
    elif root:
        rows = await db.fetchall(
            "SELECT id, document, created_at, root_path FROM chat_sessions "
            "WHERE root_path = ? ORDER BY created_at DESC LIMIT ?",
            (root, limit),
        )
    elif q:
        rows = await db.fetchall(
            "SELECT id, document, created_at, root_path FROM chat_sessions "
            "WHERE document LIKE ? ORDER BY created_at DESC LIMIT ?",
            (f"%{q}%", limit),
        )
    else:
        rows = await db.fetchall(
            "SELECT id, document, created_at, root_path FROM chat_sessions "
            "ORDER BY created_at DESC LIMIT ?",
            (limit,),
        )
    import json

    sessions = []
    for row in rows:
        try:
            doc = json.loads(str(row["document"]))
        except Exception:
            doc = {}
        sessions.append(
            {
                "id": row["id"],
                "createdAt": row["created_at"],
                "rootPath": _row_root(row),
                "mode": doc.get("mode", ""),
                "status": doc.get("status", ""),
                "preview": str(doc.get("answer") or doc.get("diff") or "")[:120],
            }
        )
    return {"sessions": sessions}


@router.delete("/chat/sessions/{chat_id}", status_code=204)
async def delete_session(
    chat_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> None:
    await request.app.state.services.database.execute(
        "DELETE FROM chat_sessions WHERE id = ?", (chat_id,)
    )
