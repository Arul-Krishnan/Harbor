"""MCP server registry: add/remove servers, browse tools, control permissions."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

_FILE = "mcp-servers.json"

# Curated free open MCP servers
CURATED_SERVERS: list[dict[str, Any]] = [
    {
        "id": "filesystem",
        "label": "Filesystem",
        "description": "Read and write local files safely.",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-filesystem", "."],
        "tools": ["read_file", "write_file", "list_directory", "create_directory"],
        "requiresApproval": ["write_file", "create_directory"],
        "license": "MIT",
        "url": "https://github.com/modelcontextprotocol/servers",
        "builtin": True,
    },
    {
        "id": "git",
        "label": "Git",
        "description": "Git operations: log, diff, blame, status.",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-git", "--repository", "."],
        "tools": ["git_log", "git_diff", "git_blame", "git_status", "git_show"],
        "requiresApproval": [],
        "license": "MIT",
        "url": "https://github.com/modelcontextprotocol/servers",
        "builtin": True,
    },
    {
        "id": "fetch",
        "label": "Fetch",
        "description": "Fetch web pages and convert to Markdown.",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-fetch"],
        "tools": ["fetch"],
        "requiresApproval": ["fetch"],
        "license": "MIT",
        "url": "https://github.com/modelcontextprotocol/servers",
        "builtin": True,
    },
    {
        "id": "sqlite",
        "label": "SQLite",
        "description": "Query and inspect SQLite databases.",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-sqlite"],
        "tools": ["query", "list_tables", "describe_table"],
        "requiresApproval": ["query"],
        "license": "MIT",
        "url": "https://github.com/modelcontextprotocol/servers",
        "builtin": True,
    },
    {
        "id": "memory",
        "label": "Memory",
        "description": "Persistent key-value memory for agents.",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-memory"],
        "tools": ["store", "retrieve", "list", "delete"],
        "requiresApproval": [],
        "license": "MIT",
        "url": "https://github.com/modelcontextprotocol/servers",
        "builtin": True,
    },
    {
        "id": "sequential-thinking",
        "label": "Sequential Thinking",
        "description": "Structured step-by-step reasoning tool.",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@modelcontextprotocol/server-sequential-thinking"],
        "tools": ["think"],
        "requiresApproval": [],
        "license": "MIT",
        "url": "https://github.com/modelcontextprotocol/servers",
        "builtin": True,
    },
    {
        "id": "playwright",
        "label": "Playwright",
        "description": "Browser automation for testing and scraping.",
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "@playwright/mcp"],
        "tools": ["navigate", "click", "type", "screenshot", "evaluate"],
        "requiresApproval": ["navigate", "click", "type"],
        "license": "Apache-2.0",
        "url": "https://github.com/microsoft/playwright-mcp",
        "builtin": True,
    },
]

CURATED_BY_ID: dict[str, dict[str, Any]] = {s["id"]: s for s in CURATED_SERVERS}


def _path(data_dir: Path) -> Path:
    return data_dir / _FILE


def read_servers(data_dir: Path) -> list[dict[str, Any]]:
    """Return saved server configs merged with curated catalog."""
    saved: dict[str, dict[str, Any]] = {}
    try:
        raw = json.loads(_path(data_dir).read_text(encoding="utf-8"))
        if isinstance(raw, list):
            for item in raw:
                if isinstance(item, dict) and isinstance(item.get("id"), str):
                    saved[item["id"]] = item
    except (OSError, json.JSONDecodeError):
        pass

    result = []
    for entry in CURATED_SERVERS:
        sid = entry["id"]
        merged = {**entry}
        if sid in saved:
            s = saved[sid]
            for field in ("enabled", "command", "args", "env", "allowedTools", "requiresApproval"):
                if field in s:
                    merged[field] = s[field]
        result.append(merged)

    # User-added custom servers
    for sid, s in saved.items():
        if sid not in CURATED_BY_ID:
            result.append(s)

    return result


def write_server(data_dir: Path, server_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    saved: list[dict[str, Any]] = []
    try:
        raw = json.loads(_path(data_dir).read_text(encoding="utf-8"))
        if isinstance(raw, list):
            saved = [item for item in raw if isinstance(item, dict)]
    except (OSError, json.JSONDecodeError):
        pass

    existing = next((item for item in saved if item.get("id") == server_id), None)
    if existing is None:
        catalog = CURATED_BY_ID.get(server_id, {})
        existing = {"id": server_id, **{k: v for k, v in catalog.items()}}
        saved.append(existing)

    for field in (
        "enabled",
        "command",
        "args",
        "env",
        "allowedTools",
        "requiresApproval",
        "label",
        "description",
        "transport",
    ):
        if field in patch:
            existing[field] = patch[field]

    data_dir.mkdir(parents=True, exist_ok=True)
    _path(data_dir).write_text(json.dumps(saved, indent=2) + "\n", encoding="utf-8")
    return existing


def delete_server(data_dir: Path, server_id: str) -> None:
    saved: list[dict[str, Any]] = []
    try:
        raw = json.loads(_path(data_dir).read_text(encoding="utf-8"))
        if isinstance(raw, list):
            saved = [item for item in raw if isinstance(item, dict)]
    except (OSError, json.JSONDecodeError):
        pass
    saved = [item for item in saved if item.get("id") != server_id]
    data_dir.mkdir(parents=True, exist_ok=True)
    _path(data_dir).write_text(json.dumps(saved, indent=2) + "\n", encoding="utf-8")
