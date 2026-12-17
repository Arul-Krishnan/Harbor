"""MCP server management routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from harbor_backend.auth import require_token
from harbor_backend.mcp.registry import (
    CURATED_SERVERS,
    delete_server,
    read_servers,
    write_server,
)

router = APIRouter()


def _data_dir(request: Request) -> Any:
    return request.app.state.services.settings.data_dir


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


@router.get("/mcp/catalog")
async def get_catalog(_: None = Depends(require_token)) -> dict[str, Any]:
    """Return the curated MCP server catalog."""
    return {"servers": CURATED_SERVERS}


@router.get("/mcp/servers")
async def list_servers(
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    servers = read_servers(_data_dir(request))
    return {"servers": servers}


@router.put("/mcp/servers/{server_id}")
async def upsert_server(
    server_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    saved = write_server(_data_dir(request), server_id, payload)
    return saved


@router.delete("/mcp/servers/{server_id}")
async def remove_server(
    server_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    delete_server(_data_dir(request), server_id)
    return {"deleted": server_id}


@router.get("/mcp/servers/{server_id}/tools")
async def list_tools(
    server_id: str,
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Return the tools for a server (from catalog; live introspection not yet implemented)."""
    servers = read_servers(_data_dir(request))
    server = next((s for s in servers if s.get("id") == server_id), None)
    if server is None:
        raise _err(404, "not_found", f"Server '{server_id}' not found.")
    tools = server.get("tools") or []
    requires_approval = set(server.get("requiresApproval") or [])
    return {
        "tools": [
            {
                "name": t,
                "requiresApproval": t in requires_approval,
            }
            for t in tools
        ]
    }


@router.put("/mcp/servers/{server_id}/permissions")
async def set_permissions(
    server_id: str,
    payload: dict[str, Any],
    request: Request,
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Set which tools are allowed and which require approval."""
    allowed_tools = payload.get("allowedTools")
    requires_approval = payload.get("requiresApproval")
    patch: dict[str, Any] = {}
    if allowed_tools is not None:
        patch["allowedTools"] = allowed_tools
    if requires_approval is not None:
        patch["requiresApproval"] = requires_approval
    saved = write_server(_data_dir(request), server_id, patch)
    return saved
