import { useEffect, useRef, useState } from "react";
import { TerminalView } from "../terminal/TerminalView";
import { useConnectionStore } from "../../store/connection-store";
import { useProblemStore, type ProblemItem } from "../../store/problem-store";
import { useUiStore, type PanelTab } from "../../store/ui-store";
import { useChatStore } from "../../store/chat-store";
import { useWorkspaceStore } from "../../store/workspace-store";
import { getDesktop } from "../../desktop/bridge";
import { cn } from "../../lib/format";

const tabs: Array<{ id: PanelTab; label: string }> = [
  { id: "output", label: "Output" },
  { id: "problems", label: "Problems" },
  { id: "terminal", label: "Terminal" },
  { id: "chat", label: "Chat" },
];

export function Panel() {
  const height = useUiStore((state) => state.panelHeight);
  const active = useUiStore((state) => state.activePanel);
  const setPanel = useUiStore((state) => state.setPanel);
  const lines = useConnectionStore((state) => state.lines);
  const problems = useProblemStore((state) => state.items);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof endRef.current?.scrollIntoView === "function") {
      endRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [lines.length]);

  return (
    <section aria-label="Panel" className="flex shrink-0 flex-col border-t border-line bg-panel" style={{ height }}>
      <div className="flex h-8 items-center gap-1 px-2" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            className={cn("rounded px-2 py-1 text-xs", active === tab.id ? "text-ink" : "text-muted")}
            style={active === tab.id ? { background: "var(--hb-hover)" } : undefined}
            onClick={() => setPanel(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pb-2 font-mono text-xs leading-5">
        {active === "output" ? (
          <div className="min-h-0 flex-1 overflow-auto">
            {lines.length === 0 ? (
              <p className="text-muted">Service events will show up here. Nothing has been logged yet.</p>
            ) : (
              lines.map((line) => (
                <p key={line.id} className={line.level === "error" ? "text-danger" : "text-muted"}>
                  <span className="mr-2 text-faint">{line.at.slice(11, 19)}</span>
                  {line.message}
                </p>
              ))
            )}
            <div ref={endRef} />
          </div>
        ) : active === "terminal" ? (
          <TerminalView />
        ) : active === "chat" ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
            <p className="text-muted">The AI chat panel is on the right side of the editor.</p>
            <button
              type="button"
              className="rounded border border-line px-2 py-1 text-xs hover:text-ink"
              onClick={() => useChatStore.getState().setChatPanelOpen(true)}
            >
              Open chat panel
            </button>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            {problems.length === 0 ? (
              <p className="text-muted">No diagnostics yet. Language servers report problems here after a file is open.</p>
            ) : (
              <>
                <FixAllInFile problems={problems} />
                {problems.map((problem) => (
                  <ProblemRow key={`${problem.relativePath}:${problem.line}:${problem.message}`} problem={problem} />
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function FixAllInFile({ problems }: { problems: ProblemItem[] }) {
  const session = useWorkspaceStore((state) => state.session);
  const [fixing, setFixing] = useState(false);
  const active = problems[0]?.relativePath;
  const fileProblems = problems.filter((p) => p.relativePath === active);
  if (fileProblems.length < 2) return null;

  async function fixAll(): Promise<void> {
    if (!session || !active) return;
    setFixing(true);
    try {
      const store = useChatStore.getState();
      let sessionId = store.activeSessionId;
      if (!sessionId) sessionId = store.newSession();
      store.setChatPanelOpen(true);
      const issues = fileProblems.map((p) => `Line ${p.line}: ${p.message}`).join("\n");
      const prompt = `Fix all these diagnostics in ${active}:\n${issues}`;
      const msgId = Math.random().toString(36).slice(2, 10);
      store.addMessage(sessionId, { id: msgId, role: "user", content: prompt, mode: "edit", createdAt: Date.now() });
      const assistantId = Math.random().toString(36).slice(2, 10);
      store.addMessage(sessionId, { id: assistantId, role: "assistant", content: "", mode: "edit", thinking: true, createdAt: Date.now() });
      const result = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/chat",
        body: { root: session.rootPath, mode: "edit", prompt, modelId: "" },
      });
      const body = result.body as { answer?: string; diff?: string; error?: { message?: string } };
      store.updateMessage(sessionId, assistantId, {
        thinking: false,
        content: body.answer ?? "",
        diff: body.diff,
        error: result.ok ? undefined : (body.error?.message ?? "Fix failed."),
      });
    } catch { /* ignore */ } finally {
      setFixing(false);
    }
  }

  return (
    <div className="mb-1 flex items-center justify-between">
      <span className="text-[10px] text-faint">{fileProblems.length} issues in {active.split("/").pop()}</span>
      <button
        type="button"
        className="rounded border border-line px-1.5 py-0.5 text-[10px] text-muted hover:text-ink disabled:opacity-40"
        onClick={() => void fixAll()}
        disabled={fixing || !session}
      >
        {fixing ? "…" : "✦ Fix all in file"}
      </button>
    </div>
  );
}

function ProblemRow({ problem }: { problem: ProblemItem }) {
  const session = useWorkspaceStore((state) => state.session);
  const [fixing, setFixing] = useState(false);

  async function fixWithAi(): Promise<void> {
    if (!session) return;
    setFixing(true);
    try {
      const store = useChatStore.getState();
      let sessionId = store.activeSessionId;
      if (!sessionId) sessionId = store.newSession();
      store.setChatPanelOpen(true);
      const prompt = `Fix this diagnostic error in ${problem.relativePath} at line ${problem.line}:\n${problem.message}`;
      const msgId = Math.random().toString(36).slice(2, 10);
      store.addMessage(sessionId, { id: msgId, role: "user", content: prompt, mode: "edit", createdAt: Date.now() });
      const assistantId = Math.random().toString(36).slice(2, 10);
      store.addMessage(sessionId, { id: assistantId, role: "assistant", content: "", mode: "edit", thinking: true, createdAt: Date.now() });
      const result = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/chat",
        body: { root: session.rootPath, mode: "edit", prompt, modelId: "" },
      });
      const body = result.body as { answer?: string; diff?: string; error?: { message?: string } };
      store.updateMessage(sessionId, assistantId, {
        thinking: false,
        content: body.answer ?? "",
        diff: body.diff,
        error: result.ok ? undefined : (body.error?.message ?? "Fix failed."),
      });
    } catch {
      // ignore
    } finally {
      setFixing(false);
    }
  }

  return (
    <div className={`flex items-start justify-between gap-2 py-0.5 ${problem.severity === "error" ? "text-danger" : "text-muted"}`}>
      <span className="min-w-0 truncate">
        {problem.relativePath}:{problem.line} {problem.message}
      </span>
      <button
        type="button"
        className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] text-muted hover:text-ink disabled:opacity-40"
        onClick={() => void fixWithAi()}
        disabled={fixing || !session}
        title="Fix with AI"
      >
        {fixing ? "…" : "✦ Fix"}
      </button>
    </div>
  );
}
