"""Lead and report routes."""

from typing import Any, cast
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response

from harbor_backend.auth import require_token
from harbor_backend.clock import to_iso
from harbor_backend.reports.export import consolidate, producer_cannot_approve, render

router = APIRouter()


@router.post("/lead")
async def lead(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    approver = str(payload.get("approver") or "")
    if producer_cannot_approve(approver):
        raise _error(400, "invalid_request", "A development agent cannot approve its own work.")
    raw = payload.get("findings")
    findings = cast(list[dict[str, Any]], raw) if isinstance(raw, list) else []
    result = consolidate(findings)
    return result


@router.post("/reports")
async def create_report(
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> Response:
    kind = str(payload.get("format") or "json")
    findings = cast(list[dict[str, Any]], payload.get("findings") or [])
    scans = cast(list[dict[str, Any]], payload.get("scannerResults") or [])
    try:
        body = render(kind, findings, scans)
    except ValueError as exc:
        raise _error(400, "invalid_request", str(exc)) from exc
    report_id = uuid4().hex
    await request.app.state.services.database.execute(
        "INSERT INTO reports (id, format, body, created_at) VALUES (?, ?, ?, ?)",
        (report_id, kind, body, to_iso(request.app.state.services.clock.now())),
    )
    media = {"json": "application/json", "html": "text/html", "pdf": "application/pdf"}[kind]
    return Response(content=body, media_type=media, headers={"X-Harbor-Report": report_id})


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})
