# MCP (Model Context Protocol) Servers

Harbor supports MCP servers via stdio and HTTP transports. MCP servers expose tools that agents can call.

## Opening the MCP view

Click the MCP icon in the activity bar (Ctrl+Shift+U) or run **Show MCP Servers** from the command palette.

## Curated servers

Harbor ships with a curated list of free, open-source MCP servers:

| Server | Tools | License |
|---|---|---|
| Filesystem | read_file, write_file, list_directory, create_directory | MIT |
| Git | git_log, git_diff, git_blame, git_status, git_show | MIT |
| Fetch | fetch | MIT |
| SQLite | query, list_tables, describe_table | MIT |
| Memory | store, retrieve, list, delete | MIT |
| Sequential Thinking | think | MIT |
| Playwright | navigate, click, type, screenshot, evaluate | Apache-2.0 |

## Enabling a server

1. Open the MCP view.
2. Select a server from the list.
3. Check **Enabled**.

## Adding a custom server

Click **+ Add** and fill in:
- **Server ID** — a unique slug (e.g. `my-server`)
- **Label** — display name
- **Command** — the stdio command (e.g. `npx -y @my/mcp-server`)

## Tool permissions

For each server you can control:
- **Allowed tools** — which tools agents may call
- **Requires approval** — tools that need user confirmation before running

Write tools (e.g. `write_file`, `navigate`) require approval by default.

## API

```
GET  /api/v1/mcp/catalog                    Curated server catalog
GET  /api/v1/mcp/servers                    Configured servers
PUT  /api/v1/mcp/servers/:id                Add or update a server
DELETE /api/v1/mcp/servers/:id              Remove a server
GET  /api/v1/mcp/servers/:id/tools          List tools for a server
PUT  /api/v1/mcp/servers/:id/permissions    Set allowed tools and approval requirements
```

## Security

- Write tools always require approval unless you explicitly disable it.
- MCP servers run as child processes with the same permissions as Harbor.
- Network MCP servers (HTTP transport) are blocked unless `HARBOR_ALLOW_REMOTE=1` is set.
- Each bot can be configured with a list of allowed MCP servers.
