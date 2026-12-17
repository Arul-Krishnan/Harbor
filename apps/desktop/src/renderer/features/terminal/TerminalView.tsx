import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { useWorkspaceStore } from "../../store/workspace-store";

export function TerminalView() {
  const session = useWorkspaceStore((state) => state.session);
  const host = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLParagraphElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const sessionIdRef = useRef("");
  const [shellName, setShellName] = useState("default");
  const [fault, setFault] = useState<string | null>(null);
  const [inlinePrompt, setInlinePrompt] = useState("");
  const [inlineOpen, setInlineOpen] = useState(false);
  const [inlineBusy, setInlineBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k" && !e.shiftKey && !e.altKey) {
        // Only open when terminal panel is focused
        const active = document.activeElement;
        if (active && host.current?.contains(active)) {
          e.preventDefault();
          setInlineOpen((v) => !v);
        }
      }
      if (e.key === "Escape") setInlineOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function applyInlineEdit(): Promise<void> {
    if (!inlinePrompt.trim() || !session) return;
    setInlineBusy(true);
    try {
      const result = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/chat",
        body: {
          root: session.rootPath,
          mode: "ask",
          prompt: `Generate a shell command for: ${inlinePrompt}. Reply with only the command, no explanation.`,
          modelId: "",
        },
      });
      const body = result.body as { answer?: string };
      const cmd = (body.answer ?? "").trim();
      if (cmd && termRef.current && sessionIdRef.current) {
        // Write the command into the terminal (user can review and press Enter)
        void getDesktop().writeTerminal(sessionIdRef.current, cmd);
      }
      setInlineOpen(false);
      setInlinePrompt("");
    } catch {
      // ignore
    } finally {
      setInlineBusy(false);
    }
  }

  useEffect(() => {
    const node = host.current;
    if (!node || !session) return;
    const term = new Terminal({
      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
      fontSize: 12,
      theme: { background: "#16171b", foreground: "#e7e5df" },
      cursorBlink: true,
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(node);
    fit.fit();
    let stopped = false;
    let sessionId = "";
    const desktop = getDesktop();
    const offData = desktop.onTerminalData((chunk) => {
      if (!stopped && chunk.id === sessionId) term.write(chunk.data);
    });
    const offExit = desktop.onTerminalExit((event) => {
      if (event.id === sessionId) term.writeln("\r\n[process exited]");
    });
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(node);
    void desktop.startTerminal(session.rootId, shellName).then((info) => {
      if (stopped) {
        void desktop.stopTerminal(info.id);
        return;
      }
      sessionId = info.id;
      sessionIdRef.current = info.id;
      if (note.current) note.current.textContent = info.message;
      term.onData((data) => {
        void desktop.writeTerminal(info.id, data);
      });
      term.onResize(({ cols, rows }) => {
        void desktop.resizeTerminal(info.id, cols, rows);
      });
      fit.fit();
    }).catch((error: unknown) => {
      setFault(error instanceof Error ? error.message : "The terminal could not start.");
    });
    return () => {
      stopped = true;
      termRef.current = null;
      sessionIdRef.current = "";
      observer.disconnect();
      offData();
      offExit();
      if (sessionId) void desktop.stopTerminal(sessionId);
      term.dispose();
    };
  }, [session, shellName]);

  if (!session) {
    return <p className="text-muted">Open a folder to use the terminal.</p>;
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <label className="mb-1 flex shrink-0 items-center gap-2 text-[11px] text-muted">
        Shell
        <select aria-label="Terminal shell" data-testid="terminal-shell" value={shellName} onChange={(event) => setShellName(event.target.value)} className="rounded border border-line bg-editor px-1">
          <option value="default">Default</option>
          <option value="powershell">PowerShell</option>
          <option value="cmd">Command Prompt</option>
          <option value="git-bash">Git Bash</option>
          <option value="wsl">WSL</option>
          <option value="bash">bash</option>
        </select>
        <button
          type="button"
          aria-label="Inline terminal edit"
          title="Ctrl+K: describe a command"
          className="ml-auto rounded border border-line px-1.5 py-0.5 text-[10px] hover:text-ink"
          onClick={() => setInlineOpen((v) => !v)}
        >
          ⌘K
        </button>
      </label>
      {inlineOpen && (
        <div className="mb-1 flex gap-1" data-testid="terminal-inline-edit">
          <input
            autoFocus
            aria-label="Describe terminal command"
            className="h-7 min-w-0 flex-1 rounded border border-line bg-editor px-2 text-xs"
            placeholder="Describe a command…"
            value={inlinePrompt}
            onChange={(e) => setInlinePrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void applyInlineEdit();
              if (e.key === "Escape") setInlineOpen(false);
            }}
            disabled={inlineBusy}
          />
          <button
            type="button"
            className="rounded bg-accent px-2 py-1 text-xs text-accent-ink disabled:opacity-40"
            onClick={() => void applyInlineEdit()}
            disabled={inlineBusy || !inlinePrompt.trim()}
          >
            {inlineBusy ? "…" : "Run"}
          </button>
          <button
            type="button"
            className="rounded border border-line px-2 py-1 text-xs"
            onClick={() => setInlineOpen(false)}
          >
            ✕
          </button>
        </div>
      )}
      <p ref={note} className="mb-1 shrink-0 text-[11px] text-muted" data-testid="terminal-note" />
      {fault ? <p className="text-danger">{fault}</p> : null}
      <div ref={host} className="min-h-24 flex-1" data-testid="terminal-view" />
    </div>
  );
}
