"""Chat session history: list, search, and delete."""

from typing import Any

from fastapi import APIRouter, Depends, Request

from harbor_backend.auth import require_token

router = APIRouter()


@router.get("/chat/sessions")
async def list_sessions(
    request: Request,
    q: str = "",
    limit: int = 50,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    if q:
        rows = await request.app.state.services.database.fetchall(
            "SELECT id, document, created_at FROM chat_sessions "
            "WHERE document LIKE ? ORDER BY created_at DESC LIMIT ?",
            (f"%{q}%", limit),
        )
    else:
        rows = await request.app.state.services.database.fetchall(
            "SELECT id, document, created_at FROM chat_sessions ORDER BY created_at DESC LIMIT ?",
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
