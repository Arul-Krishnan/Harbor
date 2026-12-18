"""Phase 5 tests: MCP server registry, routes, tool permissions."""

from __future__ import annotations

from fastapi.testclient import TestClient

from conftest import auth_header


def test_mcp_catalog_returns_curated_servers(client: TestClient) -> None:
    r = client.get("/api/v1/mcp/catalog", headers=auth_header())
    assert r.status_code == 200
    servers = r.json()["servers"]
    ids = {s["id"] for s in servers}
    assert "filesystem" in ids
    assert "git" in ids
    assert "fetch" in ids
    assert "sqlite" in ids
    assert "memory" in ids
    assert "sequential-thinking" in ids
    assert "playwright" in ids


def test_mcp_list_servers(client: TestClient) -> None:
    r = client.get("/api/v1/mcp/servers", headers=auth_header())
    assert r.status_code == 200
    assert isinstance(r.json()["servers"], list)


def test_mcp_upsert_and_get_server(client: TestClient, tmp_path) -> None:  # type: ignore[no-untyped-def]
    payload = {
        "id": "test-mcp",
        "label": "Test MCP",
        "description": "A test server",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@test/mcp"],
        "tools": ["tool_a", "tool_b"],
        "requiresApproval": ["tool_b"],
        "enabled": True,
    }
    r = client.put("/api/v1/mcp/servers/test-mcp", json=payload, headers=auth_header())
    assert r.status_code == 200
    assert r.json()["id"] == "test-mcp"


def test_mcp_delete_server(client: TestClient) -> None:
    client.put(
        "/api/v1/mcp/servers/del-mcp",
        json={
            "id": "del-mcp",
            "label": "Del",
            "description": "",
            "transport": "stdio",
            "tools": [],
            "requiresApproval": [],
        },
        headers=auth_header(),
    )
    r = client.delete("/api/v1/mcp/servers/del-mcp", headers=auth_header())
    assert r.status_code == 200
    assert r.json()["deleted"] == "del-mcp"


def test_mcp_list_tools_for_builtin(client: TestClient) -> None:
    r = client.get("/api/v1/mcp/servers/filesystem/tools", headers=auth_header())
    assert r.status_code == 200
    tools = r.json()["tools"]
    names = {t["name"] for t in tools}
    assert "read_file" in names
    assert "write_file" in names


def test_mcp_set_permissions(client: TestClient) -> None:
    r = client.put(
        "/api/v1/mcp/servers/filesystem/permissions",
        json={"allowedTools": ["read_file"], "requiresApproval": ["write_file"]},
        headers=auth_header(),
    )
    assert r.status_code == 200


def test_mcp_registry_read_write(tmp_path) -> None:  # type: ignore[no-untyped-def]
    from harbor_backend.mcp.registry import delete_server, read_servers, write_server

    # Initially returns curated servers
    servers = read_servers(tmp_path)
    assert any(s["id"] == "filesystem" for s in servers)

    # Write a custom server
    saved = write_server(
        tmp_path,
        "my-server",
        {
            "id": "my-server",
            "label": "My Server",
            "description": "Custom",
            "transport": "stdio",
            "command": "node",
            "args": ["server.js"],
            "tools": ["do_thing"],
            "requiresApproval": [],
            "enabled": True,
        },
    )
    assert saved["id"] == "my-server"

    # Read back includes custom server
    servers2 = read_servers(tmp_path)
    assert any(s["id"] == "my-server" for s in servers2)

    # Delete custom server
    delete_server(tmp_path, "my-server")
    servers3 = read_servers(tmp_path)
    assert not any(s["id"] == "my-server" for s in servers3)


def test_mcp_tools_not_found(client: TestClient) -> None:
    r = client.get("/api/v1/mcp/servers/nonexistent-server/tools", headers=auth_header())
    assert r.status_code == 404
