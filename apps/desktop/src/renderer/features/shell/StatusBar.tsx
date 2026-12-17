import { useState } from "react";
import { useModelChoice } from "../../store/model-store";
import { useEditorSettings } from "../../store/editor-settings-store";
import { useConnectionStore } from "../../store/connection-store";
import { useUiStore } from "../../store/ui-store";
import { useWorkspaceStore } from "../../store/workspace-store";
import { desktopAvailable, getDesktop } from "../../desktop/bridge";

export function StatusBar() {
  const status = useConnectionStore((state) => state.status);
  const health = useConnectionStore((state) => state.health);
  const session = useWorkspaceStore((state) => state.session);
  const theme = useUiStore((state) => state.theme);
  const zoom = useEditorSettings((state) => state.zoomFactor);
  const model = useModelChoice((state) => state.byMode.ask);
  const setModel = useModelChoice((state) => state.setModel);
  const toggleTheme = useUiStore((state) => state.toggleTheme);
  const [restarting, setRestarting] = useState(false);
  const [copied, setCopied] = useState(false);

  const dot =
    status.state === "connected"
      ? "#bbf7d0"
      : status.state === "connecting"
        ? "#fde68a"
        : "#fecaca";

  const label =
    status.state === "connected"
      ? "Connected"
      : status.state === "connecting"
        ? "Connecting…"
        : "Service offline";

  async function handleRestart(): Promise<void> {
    if (!desktopAvailable() || restarting) return;
    setRestarting(true);
    try {
      await getDesktop().restartBackend();
    } finally {
      setTimeout(() => setRestarting(false), 3000);
    }
  }

  function handleViewLogs(): void {
    if (!desktopAvailable()) return;
    void getDesktop().openBackendLogs();
  }

  async function copyDiagnostics(): Promise<void> {
    try {
      const r = await getDesktop().backendRequest({ method: "GET", path: "/api/v1/diagnostics" });
      const text = JSON.stringify(r.body, null, 2);
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* ignore */ }
  }

  return (
    <footer className="flex h-7 shrink-0 items-center gap-2 bg-statusbar px-2 text-xs text-accent-ink">
      {/* Connection status */}
      <span data-testid="status-connection" className="inline-flex items-center gap-1.5 font-medium">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: dot }} />
        {label}
      </span>

      {/* Restart / logs — only shown when disconnected */}
      {status.state === "disconnected" ? (
        <>
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-white/10 disabled:opacity-50"
            onClick={() => void handleRestart()}
            disabled={restarting}
            title="Restart the local backend service"
          >
            {restarting ? "Restarting…" : "↺ Restart"}
          </button>
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-white/10"
            onClick={handleViewLogs}
            title="Open the log folder"
          >
            View logs
          </button>
        </>
      ) : null}

      <span className="truncate opacity-90">{session ? session.name : "No folder"}</span>
      <span className="hidden sm:inline opacity-80">
        {status.detail ?? (health ? `v${health.version}` : "")}
      </span>

      <span className="ml-auto hidden md:inline opacity-80">Local-first · offline-ready</span>

      {/* Copy diagnostics */}
      <button
        type="button"
        className="hidden rounded px-1.5 py-0.5 hover:bg-white/10 md:inline"
        onClick={() => void copyDiagnostics()}
        title="Copy diagnostics to clipboard"
      >
        {copied ? "✓ Copied" : "Diagnostics"}
      </button>

      {/* Model picker */}
      <label className="flex items-center gap-1">
        <span className="sr-only">Model</span>
        <select
          aria-label="Status model"
          data-testid="status-model"
          className="max-w-40 truncate rounded bg-transparent"
          value={model}
          onChange={(event) => setModel("ask", event.target.value)}
        >
          <option value="">Local default</option>
          <option value="qwen2.5-coder-7b-instruct">Qwen2.5-Coder 7B</option>
          <option value="qwen3-4b">Qwen3 4B</option>
          <option value="qwen3-0.6b">Qwen3 0.6B</option>
          <option value="deepseek-r1-distill-qwen-7b">DeepSeek-R1 7B</option>
          <option value="cloud:groq:gpt-oss-20b">Cloud · gpt-oss 20B</option>
        </select>
      </label>

      <span data-testid="status-zoom">{Math.round(zoom * 100)}%</span>
      <button
        type="button"
        data-testid="status-theme"
        className="rounded px-1.5 py-0.5 hover:bg-white/10"
        onClick={toggleTheme}
      >
        {theme === "dark" ? "Dark" : "Light"}
      </button>
    </footer>
  );
}
