import { useEffect, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { cn } from "../../lib/format";

interface McpServer {
  id: string;
  label: string;
  description: string;
  transport: string;
  command?: string;
  args?: string[];
  tools: string[];
  requiresApproval: string[];
  enabled?: boolean;
  builtin?: boolean;
  license?: string;
  url?: string;
}

interface McpTool {
  name: string;
  requiresApproval: boolean;
}

export function McpView() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tools, setTools] = useState<McpTool[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newServerId, setNewServerId] = useState("");
  const [newServerLabel, setNewServerLabel] = useState("");
  const [newServerCommand, setNewServerCommand] = useState("");
  const [showAdd, setShowAdd] = useState(false);

  useEffect(() => {
    void load();
  }, []);

  async function load(): Promise<void> {
    try {
      const srvR = await getDesktop().backendRequest({ method: "GET", path: "/api/v1/mcp/servers" });
      setServers((srvR.body as { servers?: McpServer[] }).servers ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load MCP servers.");
    }
  }

  async function selectServer(id: string): Promise<void> {
    setSelected(id);
    try {
      const r = await getDesktop().backendRequest({ method: "GET", path: `/api/v1/mcp/servers/${id}/tools` });
      setTools((r.body as { tools?: McpTool[] }).tools ?? []);
    } catch {
      setTools([]);
    }
  }

  async function toggleEnabled(server: McpServer): Promise<void> {
    setSaving(true);
    try {
      await getDesktop().backendRequest({
        method: "PUT",
        path: `/api/v1/mcp/servers/${server.id}`,
        body: { enabled: !server.enabled },
      });
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function toggleApproval(serverId: string, toolName: string, currentlyRequired: boolean): Promise<void> {
    const server = servers.find((s) => s.id === serverId);
    if (!server) return;
    const current = server.requiresApproval ?? [];
    const next = currentlyRequired
      ? current.filter((t) => t !== toolName)
      : [...current, toolName];
    await getDesktop().backendRequest({
      method: "PUT",
      path: `/api/v1/mcp/servers/${serverId}/permissions`,
      body: { requiresApproval: next },
    });
    await load();
    await selectServer(serverId);
  }

  async function addCustomServer(): Promise<void> {
    if (!newServerId.trim() || !newServerCommand.trim()) return;
    setSaving(true);
    try {
      await getDesktop().backendRequest({
        method: "PUT",
        path: `/api/v1/mcp/servers/${newServerId}`,
        body: {
          id: newServerId,
          label: newServerLabel || newServerId,
          description: "Custom MCP server",
          transport: "stdio",
          command: newServerCommand,
          args: [],
          tools: [],
          requiresApproval: [],
          enabled: true,
        },
      });
      setShowAdd(false);
      setNewServerId("");
      setNewServerLabel("");
      setNewServerCommand("");
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function removeServer(id: string): Promise<void> {
    await getDesktop().backendRequest({ method: "DELETE", path: `/api/v1/mcp/servers/${id}`, body: {} });
    if (selected === id) setSelected(null);
    await load();
  }

  const selectedServer = servers.find((s) => s.id === selected);

  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm" data-testid="mcp-view">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">MCP Servers</span>
        <button
          type="button"
          className="rounded border border-line px-1.5 py-0.5 text-[11px] hover:text-ink"
          onClick={() => setShowAdd((v) => !v)}
        >
          + Add
        </button>
      </div>

      {showAdd && (
        <div className="border-b border-line px-3 py-2 space-y-1.5">
          <input
            aria-label="Server ID"
            className="h-7 w-full rounded border border-line bg-canvas px-2 text-xs"
            placeholder="server-id (e.g. my-server)"
            value={newServerId}
            onChange={(e) => setNewServerId(e.target.value)}
          />
          <input
            aria-label="Server label"
            className="h-7 w-full rounded border border-line bg-canvas px-2 text-xs"
            placeholder="Label"
            value={newServerLabel}
            onChange={(e) => setNewServerLabel(e.target.value)}
          />
          <input
            aria-label="Command"
            className="h-7 w-full rounded border border-line bg-canvas px-2 text-xs font-mono"
            placeholder="Command (e.g. npx -y @my/mcp-server)"
            value={newServerCommand}
            onChange={(e) => setNewServerCommand(e.target.value)}
          />
          <div className="flex gap-2">
            <button type="button" className="rounded bg-accent px-2 py-1 text-xs text-accent-ink disabled:opacity-40" disabled={saving || !newServerId.trim()} onClick={() => void addCustomServer()}>Add</button>
            <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => setShowAdd(false)}>Cancel</button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Server list */}
        <div className="flex w-44 shrink-0 flex-col overflow-y-auto border-r border-line">
          {servers.map((server) => (
            <div
              key={server.id}
              className={cn(
                "group flex cursor-pointer items-center justify-between px-2 py-1.5 text-[11px]",
                selected === server.id ? "bg-accent/10 text-ink" : "text-muted hover:bg-hover",
              )}
              onClick={() => void selectServer(server.id)}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", server.enabled ? "bg-green-400" : "bg-line")} />
                  <span className="truncate font-medium">{server.label}</span>
                </div>
                {server.license && <span className="text-[10px] text-faint">{server.license}</span>}
              </div>
              {!server.builtin && (
                <button type="button" className="ml-1 hidden text-faint hover:text-danger group-hover:block" onClick={(e) => { e.stopPropagation(); void removeServer(server.id); }}>×</button>
              )}
            </div>
          ))}
        </div>

        {/* Server detail */}
        {selectedServer ? (
          <div className="flex min-w-0 flex-1 flex-col overflow-auto p-3 space-y-3">
            <div>
              <h3 className="font-semibold">{selectedServer.label}</h3>
              <p className="mt-0.5 text-xs text-muted">{selectedServer.description}</p>
              {selectedServer.url && (
                <a href={selectedServer.url} target="_blank" rel="noreferrer" className="text-[11px] text-accent hover:underline">{selectedServer.url}</a>
              )}
            </div>

            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={selectedServer.enabled ?? false}
                  onChange={() => void toggleEnabled(selectedServer)}
                  disabled={saving}
                />
                Enabled
              </label>
            </div>

            {selectedServer.command && (
              <div>
                <p className="text-[10px] text-faint uppercase tracking-wide">Command</p>
                <code className="mt-0.5 block rounded bg-canvas px-2 py-1 font-mono text-[11px]">
                  {selectedServer.command} {(selectedServer.args ?? []).join(" ")}
                </code>
              </div>
            )}

            <div>
              <p className="text-[10px] text-faint uppercase tracking-wide">Tools</p>
              {tools.length === 0 ? (
                <p className="mt-1 text-xs text-faint">No tools listed.</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {tools.map((tool) => (
                    <li key={tool.name} className="flex items-center justify-between text-xs">
                      <span className="font-mono">{tool.name}</span>
                      <label className="flex items-center gap-1 text-[11px] text-muted">
                        <input
                          type="checkbox"
                          checked={tool.requiresApproval}
                          onChange={() => void toggleApproval(selectedServer.id, tool.name, tool.requiresApproval)}
                        />
                        Requires approval
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-faint">
            Select a server to configure it.
          </div>
        )}
      </div>

      {error && <p className="px-3 py-2 text-xs text-danger">{error}</p>}
    </div>
  );
}
