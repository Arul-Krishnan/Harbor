import { useEffect, useRef, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { CLOUD_MODELS } from "../../../shared/cloud-catalog";
import { useModelChoice } from "../../store/model-store";
import { useWorkspaceStore } from "../../store/workspace-store";
import { useChatStore, type ChatMessage, type ChatMode, type ChatSession, type ChangedFile, type AgentRun } from "../../store/chat-store";
import { useEditorStore } from "../../store/editor-store";
import { cn } from "../../lib/format";
import { AgentRunView } from "./AgentRunView";
import { useBots, getBotById } from "../../store/bot-store";

// ─── Minimal Markdown renderer ────────────────────────────────────────────────
// Handles fenced code blocks, inline code, bold, italic, links, and paragraphs.
// Prevents raw JSON from leaking into the chat view.

function renderMarkdown(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Split on fenced code blocks first
  const parts = text.split(/(```[\s\S]*?```)/g);
  let key = 0;
  for (const part of parts) {
    if (part.startsWith("```")) {
      const lines = part.slice(3).split("\n");
      const lang = (lines[0] ?? "").trim();
      const code = lines.slice(1).join("\n").replace(/```$/, "").trimEnd();
      nodes.push(
        <div key={key++} className="my-1.5 rounded border border-line bg-canvas">
          {lang && <div className="border-b border-line px-2 py-0.5 text-[10px] text-faint font-mono">{lang}</div>}
          <pre className="overflow-auto px-3 py-2 text-[11px] font-mono leading-5">{code}</pre>
        </div>
      );
    } else {
      // Inline rendering: bold, italic, inline code, line breaks
      const lines = part.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) {
          if (i > 0) nodes.push(<br key={key++} />);
          continue;
        }
        nodes.push(<span key={key++}>{renderInline(line)}</span>);
        if (i < lines.length - 1) nodes.push(<br key={key++} />);
      }
    }
  }
  return nodes;
}

function renderInline(text: string): React.ReactNode[] {
  // Split on inline code, bold, italic
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("`") && tok.endsWith("`")) {
      return <code key={i} className="rounded bg-canvas px-1 font-mono text-[11px]">{tok.slice(1, -1)}</code>;
    }
    if (tok.startsWith("**") && tok.endsWith("**")) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith("*") && tok.endsWith("*")) {
      return <em key={i}>{tok.slice(1, -1)}</em>;
    }
    return tok;
  });
}

// ─── Context meter ────────────────────────────────────────────────────────────

interface ContextBreakdown {
  system?: number;
  rules?: number;
  files?: number;
  history?: number;
  toolOutput?: number;
}

function ContextMeter({ breakdown, numCtx }: { breakdown: ContextBreakdown; numCtx: number }) {
  const safeBreakdown: ContextBreakdown =
    breakdown && typeof breakdown === "object" ? breakdown : {};
  const total = Object.values(safeBreakdown).reduce((a, b) => a + (b ?? 0), 0);
  const pct = numCtx > 0 ? Math.min(100, Math.round((total / numCtx) * 100)) : 0;
  const warn = pct >= 75;
  return (
    <div className="shrink-0 border-b border-line bg-canvas/40 px-2 py-1 text-[10px]">
      <div className="flex items-center justify-between">
        <span className={warn ? "text-warning" : "text-faint"}>
          {total.toLocaleString()} / {numCtx > 0 ? numCtx.toLocaleString() : "?"} tokens
          {warn ? " ⚠" : ""}
        </span>
        <span className="text-faint">{pct}%</span>
      </div>
      <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-line">
        <div
          className={cn("h-full rounded-full transition-all", warn ? "bg-warning" : "bg-accent")}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="mt-0.5 flex gap-2 text-faint">
        {Object.entries(safeBreakdown).map(([k, v]) =>
          v ? <span key={k}>{k}:{v}</span> : null
        )}
      </div>
    </div>
  );
}

const MODES: ChatMode[] = ["ask", "edit", "agent", "plan"];

function makeId(): string {
  return Math.random().toString(36).slice(2, 10);
}

// Active abort controller for the in-flight request
let activeAbort: AbortController | null = null;
// Active agent run id for stop
let activeAgentRunId: string | null = null;
// Resume callbacks keyed by assistantMsgId — called by approval/clarify buttons
const _resumeCallbacks = new Map<string, (value: unknown) => void>();

// ─── Composer ────────────────────────────────────────────────────────────────

function Composer({
  onSend,
  onStop,
  disabled,
  sending,
}: {
  onSend: (prompt: string, mode: ChatMode, modelId: string, botId?: string) => void;
  onStop: () => void;
  disabled: boolean;
  sending: boolean;
}) {
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<ChatMode>("ask");
  const [catalogModels, setCatalogModels] = useState<Array<{ id: string; displayName: string }>>([]);
  const [atFiles, setAtFiles] = useState<string[]>([]);
  const [atOpen, setAtOpen] = useState(false);
  const [atQuery, setAtQuery] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const atButtonRef = useRef<HTMLButtonElement>(null);
  const atPopoverRef = useRef<HTMLDivElement>(null);
  const selected = useModelChoice((state) => state.byMode[mode] ?? "");
  const setModel = useModelChoice((state) => state.setModel);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const session = useWorkspaceStore((state) => state.session);
  const { bots } = useBots();
  const activeBotId = useChatStore((state) => state.activeBotId);
  const setActiveBotId = useChatStore((state) => state.setActiveBotId);
  const activeBot = activeBotId ? getBotById(activeBotId) : null;

  useEffect(() => {
    void getDesktop()
      .backendRequest({ method: "GET", path: "/api/v1/catalog/models" })
      .then((r) => {
        const body = r.body as { models?: Array<{ id: string; displayName: string }> };
        setCatalogModels(body.models ?? []);
      })
      .catch(() => undefined);
  }, []);

  // Close @ picker on click-outside
  useEffect(() => {
    if (!atOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (
        atPopoverRef.current?.contains(e.target as Node) ||
        atButtonRef.current?.contains(e.target as Node)
      ) return;
      setAtOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [atOpen]);

  function openAtMenu(): void {
    if (atOpen) { setAtOpen(false); return; }
    if (!session) return;
    void getDesktop().listProjectFiles(session.rootId).then((files) => {
      setAtFiles(files);
      setAtOpen(true);
      setAtQuery("");
    }).catch(() => undefined);
  }

  function attachFile(file: string): void {
    setAttachedFiles((prev) => prev.includes(file) ? prev : [...prev, file]);
    setAtOpen(false);
  }

  async function attachGitDiff(): Promise<void> {
    if (!session) return;
    setAtOpen(false);
    try {
      const status = await getDesktop().gitStatus(session.rootId);
      const diffs = await Promise.all(
        (status.files ?? []).filter((f) => f.unstaged).slice(0, 5).map((f) =>
          getDesktop().gitDiff(session.rootId, f.path, false).catch(() => ""),
        ),
      );
      const combined = diffs.join("\n").slice(0, 4000);
      if (combined) setPrompt((p) => p + (p ? "\n" : "") + "```diff\n" + combined + "\n```");
    } catch {
      // ignore
    }
  }

  function submit(): void {
    const parts: string[] = [];
    if (attachedFiles.length > 0 && session) {
      // Inline file contents into the prompt
      for (const f of attachedFiles) {
        const buf = useEditorStore.getState().buffers[f];
        if (buf) parts.push(`@${f}\n\`\`\`\n${buf.text.slice(0, 2000)}\n\`\`\``);
        else parts.push(`@${f}`);
      }
    }
    let text = [...parts, prompt].join("\n").trim();
    if (!text || disabled) return;
    // Resolve @botname mentions: extract first @mention that matches a bot id
    let resolvedBotId = activeBotId ?? undefined;
    const mentionMatch = text.match(/@([a-z0-9][a-z0-9_-]*)/);
    if (mentionMatch) {
      const mentionedBot = bots.find((b) => b.id === mentionMatch[1]);
      if (mentionedBot) {
        resolvedBotId = mentionedBot.id;
        text = text.replace(mentionMatch[0], "").trim();
      }
    }
    onSend(text, mode, selected, resolvedBotId);
    setPrompt("");
    setAttachedFiles([]);
  }

  return (
    <div className="shrink-0 border-t border-line bg-editor p-2">
      {/* Mode + model row */}
      <div className="mb-1.5 flex items-center gap-1.5 text-xs">
        {MODES.map((m) => (
          <button
            key={m}
            type="button"
            className={cn(
              "rounded px-2 py-0.5 capitalize",
              mode === m ? "bg-accent/20 text-accent" : "text-muted hover:text-ink",
            )}
            onClick={() => setMode(m)}
          >
            {m}
          </button>
        ))}
        {/* Bot picker */}
        <select
          aria-label="Active bot"
          className="h-6 rounded border border-line bg-canvas px-1 text-[11px] text-ink"
          value={activeBotId ?? ""}
          onChange={(e) => setActiveBotId(e.target.value || null)}
        >
          <option value="">{activeBot ? "No bot" : "Bot…"}</option>
          {bots.map((b) => (
            <option key={b.id} value={b.id}>{b.icon} {b.name}</option>
          ))}
        </select>
        <div className="ml-auto">
          <select
            aria-label="Chat model"
            className="h-6 rounded border border-line bg-canvas px-1 text-[11px] text-ink"
            value={selected}
            onChange={(e) => setModel(mode, e.target.value)}
          >
            <option value="">Local default</option>
            {catalogModels.map((m) => (
              <option key={m.id} value={m.id}>{m.displayName}</option>
            ))}
            {CLOUD_MODELS.map((m) => (
              <option key={m.id} value={m.id}>Cloud · {m.displayName}</option>
            ))}
          </select>
        </div>
      </div>
      {/* Attached files */}
      {attachedFiles.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-1">
          {attachedFiles.map((f) => (
            <span key={f} className="flex items-center gap-0.5 rounded bg-accent/15 px-1.5 py-0.5 text-[10px]">
              @{f.split("/").pop()}
              <button
                type="button"
                aria-label={`Remove ${f}`}
                className="text-faint hover:text-danger"
                onClick={() => setAttachedFiles((prev) => prev.filter((x) => x !== f))}
              >×</button>
            </span>
          ))}
        </div>
      )}
      {/* @ context picker */}
      {atOpen && (
        <div
          ref={atPopoverRef}
          role="dialog"
          aria-label="Add context"
          className="mb-1 max-h-40 overflow-auto rounded border border-line bg-canvas text-[11px]"
          onKeyDown={(e) => { if (e.key === "Escape") { setAtOpen(false); atButtonRef.current?.focus(); } }}
        >
          <div className="sticky top-0 flex items-center gap-1 bg-canvas px-2 py-1">
            <input
              autoFocus
              aria-label="Filter files"
              className="h-6 min-w-0 flex-1 rounded border border-line bg-editor px-2"
              placeholder="Filter files…"
              value={atQuery}
              onChange={(e) => setAtQuery(e.target.value)}
            />
            <button
              type="button"
              aria-label="Close context picker"
              className="shrink-0 text-faint hover:text-ink"
              onClick={() => { setAtOpen(false); atButtonRef.current?.focus(); }}
            >×</button>
          </div>
          {atQuery && (
            <button
              type="button"
              className="block w-full px-2 py-0.5 text-left text-faint hover:bg-hover"
              onClick={() => setAtQuery("")}
            >
              Clear filter
            </button>
          )}
          <button
            type="button"
            className="block w-full px-2 py-1 text-left hover:bg-hover"
            onClick={() => void attachGitDiff()}
          >
            📋 Git diff (unstaged)
          </button>
          {atFiles
            .filter((f) => !atQuery || f.toLowerCase().includes(atQuery.toLowerCase()))
            .slice(0, 30)
            .map((f) => (
              <button
                key={f}
                type="button"
                className="block w-full truncate px-2 py-1 text-left hover:bg-hover"
                onClick={() => attachFile(f)}
              >
                {f}
              </button>
            ))}
        </div>
      )}
      {/* Textarea */}
      <div className="flex gap-1">
        <button
          ref={atButtonRef}
          type="button"
          aria-label="Add context"
          aria-expanded={atOpen}
          aria-haspopup="dialog"
          title="@ context (files, git diff)"
          className="mt-0.5 h-7 w-7 shrink-0 rounded border border-line text-xs text-muted hover:text-ink"
          onClick={openAtMenu}
          disabled={disabled}
        >
          @
        </button>
        <textarea
          ref={textareaRef}
          aria-label="Chat prompt"
          data-testid="chat-prompt"
          className="w-full resize-none rounded border border-line bg-canvas px-2 py-1.5 text-xs leading-5 focus:border-accent"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape" && sending) {
              e.preventDefault();
              onStop();
            }
          }}
          placeholder={`${mode === "ask" ? "Ask anything…" : mode === "edit" ? "Describe the edit…" : mode === "plan" ? "Describe the plan…" : "Describe the agent task…"} (Ctrl+Enter)`}
          disabled={disabled}
        />
      </div>
      <div className="mt-1.5 flex justify-end">
        {sending ? (
          <button
            type="button"
            className="rounded bg-danger px-3 py-1 text-xs font-medium text-white"
            onClick={onStop}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="rounded bg-accent px-3 py-1 text-xs font-medium text-accent-ink disabled:opacity-40"
            onClick={submit}
            disabled={disabled || !prompt.trim()}
          >
            Send
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Message bubble ───────────────────────────────────────────────────────────

function MessageBubble({
  message,
  sessionId,
  onApply,
  onRevert,
  onRestore,
  onDelete,
  onRetry,
  onEdit,
  isLast,
}: {
  message: ChatMessage;
  sessionId: string;
  onApply: (msg: ChatMessage) => void;
  onRevert: (msg: ChatMessage) => void;
  onRestore: (msg: ChatMessage) => void;
  onDelete: (msg: ChatMessage) => void;
  onRetry?: () => void;
  onEdit?: (content: string) => void;
  isLast?: boolean;
}) {
  const [diffOpen, setDiffOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(message.content);

  if (message.role === "user") {
    return (
      <div className="flex justify-end group">
        <div className="max-w-[85%] rounded-lg bg-accent/15 px-3 py-2 text-xs leading-5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-accent">{message.mode}</span>
          {editing ? (
            <div className="mt-1">
              <textarea
                autoFocus
                className="w-full resize-none rounded border border-line bg-canvas px-2 py-1 text-xs"
                rows={3}
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onEdit?.(editText); setEditing(false); }
                  if (e.key === "Escape") setEditing(false);
                }}
              />
              <div className="mt-1 flex gap-1 justify-end">
                <button type="button" className="text-[10px] text-muted hover:text-ink" onClick={() => setEditing(false)}>Cancel</button>
                <button type="button" className="text-[10px] text-accent" onClick={() => { onEdit?.(editText); setEditing(false); }}>Resend</button>
              </div>
            </div>
          ) : (
            <p className="mt-0.5 whitespace-pre-wrap">{message.content}</p>
          )}
        </div>
        <div className="ml-1 flex flex-col gap-0.5 opacity-0 group-hover:opacity-100">
          {isLast && !editing && (
            <button type="button" title="Edit and resend" className="text-[10px] text-faint hover:text-ink" onClick={() => { setEditText(message.content); setEditing(true); }}>✎</button>
          )}
          {isLast && !editing && onRetry && (
            <button type="button" title="Retry" className="text-[10px] text-faint hover:text-ink" onClick={onRetry}>↺</button>
          )}
          <button type="button" title="Delete message" className="text-[10px] text-faint hover:text-danger" onClick={() => onDelete(message)}>×</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1 group">
      {/* Thinking indicator */}
      {message.thinking && (
        <div className="flex items-center gap-1.5 text-[11px] text-muted">
          <span className="animate-pulse">●</span> Thinking…
        </div>
      )}
      {/* Stopped indicator */}
      {message.stopped && (
        <div className="text-[10px] text-warning italic">Stopped</div>
      )}
      {/* Explored files */}
      {message.exploredFiles && message.exploredFiles.length > 0 && (
        <div className="rounded border border-line bg-canvas/50 px-2 py-1 text-[11px] text-muted">
          Explored: {message.exploredFiles.join(", ")}
        </div>
      )}
      {/* Answer / steps — hidden for agent runs (AgentRunView renders the result) */}
      {message.content && !message.agentRun && (
        <div className="rounded-lg border border-line bg-editor px-3 py-2 text-xs leading-5">
          {message.modelId && (
            <span className="mb-1 block text-[10px] text-faint">{message.modelId}</span>
          )}
          {message.compacted && (
            <span className="mb-1 block text-[10px] italic text-muted">— conversation compacted —</span>
          )}
          {message.steps && message.steps.length > 0 ? (
            <ol className="list-decimal pl-4 space-y-1">
              {message.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          ) : (
            <div className="whitespace-pre-wrap">{renderMarkdown(message.content)}</div>
          )}
          {message.contextBreakdown && message.numCtx ? (
            <ContextMeter breakdown={message.contextBreakdown} numCtx={message.numCtx} />
          ) : null}
        </div>
      )}
      {/* Diff */}
      {message.diff && (
        <div className="rounded border border-line text-[11px]">
          <button
            type="button"
            className="flex w-full items-center justify-between px-2 py-1 text-muted hover:text-ink"
            onClick={() => setDiffOpen((v) => !v)}
          >
            <span>Diff</span>
            <span>{diffOpen ? "▲" : "▼"}</span>
          </button>
          {diffOpen && (
            <pre className="max-h-48 overflow-auto px-2 pb-2 font-mono text-[10px] leading-4">
              {message.diff}
            </pre>
          )}
        </div>
      )}
      {/* Changes card */}
      {message.changedFiles && message.changedFiles.length > 0 && message.turnId && (
        <ChangesCard
          turnId={message.turnId}
          changedFiles={message.changedFiles}
          sessionId={sessionId}
        />
      )}
      {/* Pending agent files */}
      {message.pending && message.pending.length > 0 && message.status === "waiting-approval" && (
        <div className="rounded border border-line p-2 text-xs">
          <p className="mb-1 text-muted">Agent wants to write {message.pending.length} file(s):</p>
          <ul className="mb-2 space-y-0.5">
            {message.pending.map((f) => (
              <li key={f.path} className="font-mono text-[11px]">{f.path}</li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded bg-accent px-2 py-0.5 text-[11px] text-accent-ink"
              onClick={() => onApply(message)}
            >
              Apply
            </button>
            <button
              type="button"
              className="rounded border border-line px-2 py-0.5 text-[11px]"
              onClick={() => onRevert(message)}
            >
              Reject
            </button>
          </div>
        </div>
      )}
      {/* Error */}
      {message.error && (
        <details className="text-[11px] text-danger">
          <summary className="cursor-pointer">Error — click for details</summary>
          <p className="mt-1 whitespace-pre-wrap font-mono text-[10px]">
            {message.error.startsWith("{") || message.error.startsWith("[")
              ? "The model returned an unexpected response. Check the backend logs."
              : message.error}
          </p>
        </details>
      )}
      {/* Agent run view */}
      {message.agentRun && (
        <AgentRunView
          run={message.agentRun}
          onClarifyAnswer={(answer) => {
            const resume = _resumeCallbacks.get(message.id);
            if (resume) { void resume(answer); return; }
            // Fallback: POST only (stream already ended)
            const rid = message.agentRun?.runId;
            if (rid) void getDesktop().backendRequest({ method: "POST", path: `/api/v1/agent/${rid}/resume`, body: { value: answer } });
          }}
          onApprove={() => {
            const resume = _resumeCallbacks.get(message.id);
            if (resume) { void resume(true); return; }
            const rid = message.agentRun?.runId;
            if (rid) void getDesktop().backendRequest({ method: "POST", path: `/api/v1/agent/${rid}/resume`, body: { value: true } });
          }}
          onApproveAlways={() => {
            const resume = _resumeCallbacks.get(message.id);
            if (resume) { void resume({ allow: true, allowAlways: true }); return; }
            const rid = message.agentRun?.runId;
            if (rid) void getDesktop().backendRequest({ method: "POST", path: `/api/v1/agent/${rid}/resume`, body: { value: { allow: true, allowAlways: true } } });
          }}
          onDeny={() => {
            const resume = _resumeCallbacks.get(message.id);
            if (resume) { void resume(false); return; }
            const rid = message.agentRun?.runId;
            if (rid) void getDesktop().backendRequest({ method: "POST", path: `/api/v1/agent/${rid}/resume`, body: { value: false } });
          }}
          onReview={() => {
            const s = useWorkspaceStore.getState().session;
            if (!s) return;
            for (const f of (message.agentRun?.changedFiles ?? [])) {
              void useEditorStore.getState().openFile(s.rootId, f.path);
            }
          }}
          onRetry={onRetry}
        />
      )}
      {/* Checkpoint restore */}
      {message.role === "assistant" && (message.status === "applied" || message.status === "read-only") && (
        <div className="flex justify-end">
          <button
            type="button"
            className="text-[10px] text-faint hover:text-muted"
            title="Restore workspace to this checkpoint"
            onClick={() => onRestore(message)}
          >
            ↩ Restore checkpoint
          </button>
        </div>
      )}
      <div className="flex justify-end opacity-0 group-hover:opacity-100">
        <button type="button" title="Delete message" className="text-[10px] text-faint hover:text-danger" onClick={() => onDelete(message)}>× delete</button>
      </div>
    </div>
  );
}

// ─── Changes card (per AI turn) ─────────────────────────────────────────────

function ChangesCard({
  turnId,
  changedFiles,
  sessionId,
}: {
  turnId: string;
  changedFiles: ChangedFile[];
  sessionId: string;
}) {
  const store = useChatStore();
  const session = useWorkspaceStore((state) => state.session);
  const [busy, setBusy] = useState(false);

  const totalAdded = changedFiles.reduce((s, f) => s + f.added, 0);
  const totalRemoved = changedFiles.reduce((s, f) => s + f.removed, 0);

  async function acceptAll(): Promise<void> {
    setBusy(true);
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: `/api/v1/checkpoints/${turnId}/accept`,
        body: {},
      });
      const updated = changedFiles.map((f) => ({ ...f, status: "accepted" as const }));
      const msgs = store.activeSession()?.messages ?? [];
      const msg = msgs.find((m) => m.turnId === turnId);
      if (msg) store.updateMessage(sessionId, msg.id, { changedFiles: updated });
    } catch { /* ignore */ } finally { setBusy(false); }
  }

  async function revertAll(): Promise<void> {
    setBusy(true);
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: `/api/v1/checkpoints/${turnId}/revert`,
        body: {},
      });
      const updated = changedFiles.map((f) => ({ ...f, status: "reverted" as const }));
      const msgs = store.activeSession()?.messages ?? [];
      const msg = msgs.find((m) => m.turnId === turnId);
      if (msg) store.updateMessage(sessionId, msg.id, { changedFiles: updated });
    } catch { /* ignore */ } finally { setBusy(false); }
  }

  async function reapplyAll(): Promise<void> {
    setBusy(true);
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: `/api/v1/checkpoints/${turnId}/reapply`,
        body: {},
      });
      const updated = changedFiles.map((f) => ({ ...f, status: "accepted" as const }));
      const msgs = store.activeSession()?.messages ?? [];
      const msg = msgs.find((m) => m.turnId === turnId);
      if (msg) store.updateMessage(sessionId, msg.id, { changedFiles: updated });
    } catch { /* ignore */ } finally { setBusy(false); }
  }

  const allAccepted = changedFiles.every((f) => f.status === "accepted");
  const allReverted = changedFiles.every((f) => f.status === "reverted");

  return (
    <div
      data-testid="changes-card"
      className="rounded border border-line bg-canvas/60 p-2 text-[11px]"
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="font-semibold text-muted">Changes</span>
        <span className="text-faint">
          <span className="text-green-600">+{totalAdded}</span>{" "}
          <span className="text-red-500">-{totalRemoved}</span>
        </span>
      </div>
      <ul className="mb-1.5 space-y-0.5">
        {changedFiles.map((f) => (
          <li key={f.path} className="flex items-center gap-1">
            <span
              className={cn(
                "shrink-0 rounded px-1 text-[9px] font-semibold uppercase",
                f.status === "accepted" ? "bg-green-600/20 text-green-700" :
                f.status === "reverted" ? "bg-red-500/20 text-red-600" :
                "bg-yellow-500/20 text-yellow-700",
              )}
            >
              {f.status === "accepted" ? "✓" : f.status === "reverted" ? "↩" : "●"}
            </span>
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left font-mono text-faint hover:text-ink"
              title={f.path}
              onClick={() => {
                if (!session) return;
                void useEditorStore.getState().openFile(session.rootId, f.path);
              }}
            >
              {f.path.split("/").pop()}
            </button>
            <span className="shrink-0 text-faint">
              <span className="text-green-600">+{f.added}</span>{" "}
              <span className="text-red-500">-{f.removed}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-1">
        {!allAccepted && !allReverted && (
          <button
            type="button"
            disabled={busy}
            className="rounded bg-accent px-2 py-0.5 text-[10px] text-accent-ink disabled:opacity-40"
            onClick={() => void acceptAll()}
          >
            Accept All
          </button>
        )}
        {!allReverted && (
          <button
            type="button"
            disabled={busy}
            className="rounded border border-line px-2 py-0.5 text-[10px] hover:text-ink disabled:opacity-40"
            onClick={() => void revertAll()}
          >
            Revert All
          </button>
        )}
        {allReverted && (
          <button
            type="button"
            disabled={busy}
            className="rounded border border-line px-2 py-0.5 text-[10px] hover:text-ink disabled:opacity-40"
            onClick={() => void reapplyAll()}
          >
            Re-apply
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Changed-files bar ────────────────────────────────────────────────────────

function ChangedFilesBar({ files, sessionId }: { files: string[]; sessionId: string | null }) {
  const session = useWorkspaceStore((state) => state.session);
  const store = useChatStore();
  if (files.length === 0) return null;

  function undoAll(): void {
    if (!sessionId) return;
    // Revert every assistant message that has pending files
    const chatSession = store.sessions.find((s) => s.id === sessionId);
    if (!chatSession) return;
    for (const msg of chatSession.messages) {
      if (msg.role === "assistant" && msg.status === "applied" && msg.pending && msg.pending.length > 0) {
        void getDesktop().backendRequest({
          method: "POST",
          path: `/api/v1/chat/${msg.id}/revert`,
          body: {},
        }).then(() => {
          store.updateMessage(sessionId, msg.id, { status: "rejected", pending: [] });
        }).catch(() => undefined);
      }
    }
  }

  function keepAll(): void {
    if (!sessionId) return;
    const chatSession = store.sessions.find((s) => s.id === sessionId);
    if (!chatSession) return;
    for (const msg of chatSession.messages) {
      if (msg.role === "assistant" && msg.status === "waiting-approval" && msg.pending && msg.pending.length > 0) {
        void getDesktop().backendRequest({
          method: "POST",
          path: `/api/v1/chat/${msg.id}/apply`,
          body: { approved: true },
        }).then(() => {
          store.updateMessage(sessionId, msg.id, { status: "applied", pending: [] });
        }).catch(() => undefined);
      }
    }
  }

  return (
    <div className="shrink-0 border-b border-line bg-canvas/60 px-2 py-1.5 text-[11px]">
      <div className="mb-1 flex items-center justify-between">
        <span className="font-semibold text-muted">Changed files</span>
        <div className="flex gap-1">
          <button
            type="button"
            className="rounded border border-line px-1.5 py-0.5 text-[10px] hover:text-ink"
            onClick={undoAll}
          >
            Undo All
          </button>
          <button
            type="button"
            className="rounded border border-line px-1.5 py-0.5 text-[10px] hover:text-ink"
            onClick={keepAll}
          >
            Keep All
          </button>
          <button
            type="button"
            className="rounded border border-line px-1.5 py-0.5 text-[10px] hover:text-ink"
            onClick={() => {
              if (!session) return;
              for (const f of files) {
                void useEditorStore.getState().openFile(session.rootId, f);
              }
            }}
          >
            Review
          </button>
        </div>
      </div>
      <ul className="space-y-0.5">
        {files.map((f) => (
          <li key={f} className="flex items-center gap-1">
            <span className="font-mono text-faint">{f}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── Session tabs ─────────────────────────────────────────────────────────────

function SessionTabs({
  sessions,
  activeId,
  onSelect,
  onNew,
  onDelete,
  onRename,
}: {
  sessions: ChatSession[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const filtered = sessions.filter(
    (s) =>
      !search ||
      s.title.toLowerCase().includes(search.toLowerCase()) ||
      s.messages.some((m) => m.content.toLowerCase().includes(search.toLowerCase())),
  );

  return (
    <div className="flex shrink-0 flex-col border-b border-line">
      <div className="flex items-center gap-1 px-2 py-1">
        <input
          aria-label="Search chat history"
          className="h-6 min-w-0 flex-1 rounded border border-line bg-canvas px-2 text-[11px]"
          placeholder="Search history…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          type="button"
          aria-label="New chat"
          title="New chat (Ctrl+L)"
          className="rounded border border-line px-1.5 py-0.5 text-[11px] hover:text-ink"
          onClick={onNew}
        >
          +
        </button>
      </div>
      <div className="flex max-h-24 flex-col overflow-y-auto">
        {filtered.slice(-20).reverse().map((s) => (
          <div
            key={s.id}
            className={cn(
              "group flex cursor-pointer items-center justify-between px-2 py-1 text-[11px]",
              s.id === activeId ? "bg-accent/10 text-ink" : "text-muted hover:bg-hover",
            )}
            onClick={() => onSelect(s.id)}
            onDoubleClick={() => { setRenamingId(s.id); setRenameText(s.title); }}
          >
            {renamingId === s.id ? (
              <input
                autoFocus
                className="h-5 min-w-0 flex-1 rounded border border-accent bg-canvas px-1 text-[11px]"
                value={renameText}
                onChange={(e) => setRenameText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { onRename(s.id, renameText); setRenamingId(null); }
                  if (e.key === "Escape") setRenamingId(null);
                }}
                onBlur={() => setRenamingId(null)}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span className="truncate">{s.title}</span>
            )}
            <div className="ml-1 hidden shrink-0 items-center gap-0.5 group-hover:flex">
              <button
                type="button"
                aria-label="Rename session"
                className="text-faint hover:text-ink"
                onClick={(e) => { e.stopPropagation(); setRenamingId(s.id); setRenameText(s.title); }}
              >
                ✎
              </button>
              <button
                type="button"
                aria-label="Delete session"
                className="text-faint hover:text-danger"
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`Delete chat "${s.title}"?`)) onDelete(s.id);
                }}
              >
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Main ChatPanel ───────────────────────────────────────────────────────────

export function ChatPanel() {
  const session = useWorkspaceStore((state) => state.session);
  const store = useChatStore();
  const activeSession = store.activeSession();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState(false);

  // Filter sessions to current project
  const currentRootPath = session?.rootPath ?? "";
  const projectSessions = currentRootPath
    ? store.sessions.filter((s) => !s.rootPath || s.rootPath === currentRootPath)
    : store.sessions;

  // Ctrl+L: new chat
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "l") {
        e.preventDefault();
        store.newSession(currentRootPath);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store, currentRootPath]);

  function handleStop(): void {
    // FIX 3: abort the SSE fetch AND POST to backend /stop so the graph thread terminates
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    // POST to backend stop endpoint using the run id from the active agent run
    if (activeAgentRunId) {
      const runIdToStop = activeAgentRunId;
      activeAgentRunId = null;
      void getDesktop().backendRequest({
        method: "POST",
        path: `/api/v1/agent/${runIdToStop}/stop`,
        body: {},
      }).catch(() => undefined);
    }
    // Mark the last thinking/agent message as stopped
    const sessionId = store.activeSessionId;
    if (!sessionId) return;
    const msgs = store.activeSession()?.messages ?? [];
    const last = [...msgs].reverse().find((m) => m.role === "assistant" && (m.thinking || m.agentRun));
    if (last) {
      if (last.agentRun) {
        store.updateMessage(sessionId, last.id, {
          agentRun: { ...last.agentRun, stopped: true, stage: last.agentRun.stage === "done" ? "done" : last.agentRun.stage },
        });
      } else {
        store.updateMessage(sessionId, last.id, { thinking: false, stopped: true, content: last.content || "(stopped)" });
      }
    }
    setSending(false);
  }

  // Collect changed files from the active session
  const changedFiles = Array.from(
    new Set(
      (activeSession?.messages ?? [])
        .flatMap((m) => [
          ...(m.pending?.map((f) => f.path) ?? []),
          ...(m.exploredFiles ?? []),
        ])
        .filter(Boolean),
    ),
  );

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeSession?.messages.length]);

  // Ensure there's always at least one session for the current project
  useEffect(() => {
    if (projectSessions.length === 0 && session) {
      useChatStore.getState().newSession(currentRootPath);
    }
  }, [projectSessions.length, session, currentRootPath]);

  async function handleSend(prompt: string, mode: ChatMode, modelId: string, botId?: string): Promise<void> {
    if (!session) return;
    let sessionId = store.activeSessionId;
    if (!sessionId) {
      sessionId = store.newSession(session.rootPath);
    }

    // Resolve bot: inject system prompt as a prefix if a bot is active
    let effectivePrompt = prompt;
    let effectiveModelId = modelId;
    if (botId) {
      const bot = getBotById(botId);
      if (bot) {
        const project = session.name ?? "project";
        const systemExpanded = bot.systemPrompt
          .replace("{{project}}", project)
          .replace("{{selection}}", prompt.slice(0, 500))
          .replace("{{rules}}", "");
        if (systemExpanded) {
          effectivePrompt = `[Bot: ${bot.name}]\n${systemExpanded}\n\n${prompt}`;
        }
        if (bot.modelChain.primary) effectiveModelId = bot.modelChain.primary;
      }
    }

    const userMsgId = makeId();
    store.addMessage(sessionId, {
      id: userMsgId,
      role: "user",
      content: prompt,
      mode,
      createdAt: Date.now(),
    });

    const assistantMsgId = makeId();
    store.addMessage(sessionId, {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      mode,
      thinking: true,
      createdAt: Date.now(),
    });

    setSending(true);
    const abort = new AbortController();
    activeAbort = abort;
    try {
      if (modelId.startsWith("cloud:") || effectiveModelId.startsWith("cloud:")) {
        const wizard = await getDesktop().readWizard();
        if (!wizard.cloudNoticeAccepted) {
          store.updateMessage(sessionId, assistantMsgId, {
            thinking: false,
            error: "Accept the cloud notice in Choose your AI models before sending code to a provider.",
          });
          return;
        }
        const cloud = await getDesktop().completeCloud(effectiveModelId || modelId, effectivePrompt);
        store.updateMessage(sessionId, assistantMsgId, {
          thinking: false,
          content: cloud.text,
        });
        return;
      }

      // Agent/plan/ask mode: use SSE streaming agent endpoint
      if (mode === "agent" || mode === "plan" || mode === "ask") {
        const initRun: AgentRun = {
          runId: "",
          stage: "classify",
          stageOutputs: {},
          stageDurationsMs: {},
          stageErrors: {},
          plan: [],
          toolCalls: [],
          changedFiles: [],
          summary: "",
          answer: "",
          verifyPassed: null,
          verifySkipped: false,
          nextSteps: [],
          unfinished: [],
          clarifyQuestion: null,
          clarifyOptions: [],
          approvalRequest: null,
          error: null,
          stopped: false,
          promptTokens: 0,
          completionTokens: 0,
        };
        store.updateMessage(sessionId, assistantMsgId, { thinking: false, agentRun: initRun });

        const runtime = await getDesktop().getRuntime();
        const token = runtime.token ?? "";

        // FIX 6: SSE with auto-reconnect using Last-Event-ID
        let lastEventId = "";
        let reconnectAttempts = 0;
        const MAX_RECONNECT = 5;
        let runId = "";
        let currentRun: AgentRun = { ...initRun };

        const flush = (patch: Partial<AgentRun>) => {
          currentRun = { ...currentRun, ...patch };
          store.updateMessage(sessionId, assistantMsgId, { agentRun: { ...currentRun } });
        };

        // connectSSE: pass resumeValue to POST /resume instead of /run
        const connectSSE = async (resumeValue?: unknown): Promise<void> => {
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`,
            "Cache-Control": "no-cache",
            "Accept": "text/event-stream",
          };
          if (lastEventId) headers["Last-Event-ID"] = lastEventId;

          const isResume = resumeValue !== undefined && runId;
          const url = isResume
            ? runtime.backendUrl + `/api/v1/agent/${runId}/resume`
            : runtime.backendUrl + "/api/v1/agent/run";
          const body = isResume
            ? JSON.stringify({ value: resumeValue })
            : JSON.stringify({ root: session.rootPath, mode, prompt: effectivePrompt, modelId: effectiveModelId || undefined });

          const resp = token ? await fetch(
            url,
            {
              method: "POST",
              headers,
              body,
              signal: abort.signal,
            },
          ).catch(() => null) : null;

          if (!resp || !resp.ok) {
            const detail = !token ? "No auth token — backend not ready yet."
              : !resp ? "Network error — check backend is running."
              : `SSE request rejected (HTTP ${resp.status}).`;
            flush({ stage: "done" as AgentRun["stage"], error: detail });
            return;
          }

          const reader = resp.body?.getReader();
          if (!reader) return;
          const decoder = new TextDecoder();

          let buf = "";
          let eventId = "";
          let event = "";
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              const lines = buf.split("\n");
              buf = lines.pop() ?? "";
              for (const line of lines) {
                if (line.startsWith("id: ")) { eventId = line.slice(4).trim(); lastEventId = eventId; continue; }
                if (line.startsWith("event: ")) { event = line.slice(7).trim(); continue; }
                if (line === "") { event = ""; eventId = ""; continue; }
                if (!line.startsWith("data: ")) continue;
                let data: Record<string, unknown>;
                try { data = JSON.parse(line.slice(6)) as Record<string, unknown>; } catch { continue; }
                switch (event) {
                  case "run_start":
                    runId = String(data.runId ?? "");
                    activeAgentRunId = runId;
                    flush({ runId });
                    break;
                  case "stage_output": {
                    const s = String(data.stage ?? "");
                    const t = String(data.text ?? "");
                    const ms = typeof data.ms === "number" ? data.ms : undefined;
                    if (s && t) flush({
                      stageOutputs: { ...currentRun.stageOutputs, [s]: t },
                      ...(ms !== undefined ? { stageDurationsMs: { ...currentRun.stageDurationsMs, [s]: ms } } : {}),
                    });
                    break;
                  }
                  case "stage_error": {
                    const s = String(data.stage ?? "");
                    if (s) flush({
                      stageErrors: {
                        ...currentRun.stageErrors,
                        [s]: {
                          errorType: String(data.errorType ?? ""),
                          message: String(data.message ?? ""),
                          fix: String(data.fix ?? ""),
                        },
                      },
                    });
                    break;
                  }
                  case "stage":
                    flush({ stage: String(data.stage ?? "classify") as AgentRun["stage"] });
                    break;
                  case "plan": {
                    const steps = (data.steps as AgentRun["plan"]) ?? [];
                    flush({ plan: steps });
                    break;
                  }
                  case "step": {
                    const idx = Number(data.index ?? 0);
                    const status = String(data.status ?? "pending") as AgentRun["plan"][number]["status"];
                    const stepError = data.error ? String(data.error) : undefined;
                    const toolCallCount = typeof data.tool_call_count === "number" ? data.tool_call_count : undefined;
                    const newPlan = currentRun.plan.map((s, i) =>
                      i === idx ? { ...s, status, ...(stepError ? { error: stepError } : {}), ...(toolCallCount !== undefined ? { toolCallCount } : {}) } : s
                    );
                    flush({ plan: newPlan });
                    break;
                  }
                  case "tool_call":
                    flush({ toolCalls: [...currentRun.toolCalls, { name: String(data.name ?? ""), args: (data.args as Record<string, unknown>) ?? {}, result: "", error: null }] });
                    break;
                  case "tool_result": {
                    const calls = [...currentRun.toolCalls];
                    if (calls.length > 0) calls[calls.length - 1] = { ...calls[calls.length - 1], result: String(data.result ?? "") };
                    flush({ toolCalls: calls });
                    break;
                  }
                  case "clarify":
                    flush({ clarifyQuestion: String(data.question ?? ""), clarifyOptions: (data.options as string[]) ?? [], stage: "clarify" });
                    break;
                  case "approval":
                    flush({ approvalRequest: { tool: String(data.tool ?? ""), args: (data.args as Record<string, unknown>) ?? {}, step: String(data.step ?? "") } });
                    break;
                  case "stage_completed":
                    // FIX 4: stage_completed advances the timeline — mark the stage as done
                    // by recording its output duration if not already set
                    break;
                  case "waiting_approval":
                    // FIX 2: keep approvalRequest visible even after SSE stream ends.
                    // The run.runId is already set from run_start, so buttons can POST /resume.
                    flush({ stage: "act" as AgentRun["stage"] });
                    break;
                  case "verify":
                    flush({
                      verifyPassed: Boolean(data.passed),
                      verifySkipped: String(data.output ?? "").includes("skipped") || String(data.output ?? "").includes("no files changed"),
                    });
                    break;
                  case "answer":
                    flush({ answer: String(data.answer ?? ""), stage: "done" });
                    break;
                  case "report":
                    flush({
                      summary: String(data.summary ?? ""),
                      changedFiles: (data.changed_files as ChangedFile[]) ?? [],
                      verifyPassed: data.verify_passed === true ? true : data.verify_passed === false ? false : null,
                      nextSteps: (data.next_steps as string[]) ?? [],
                      unfinished: (data.unfinished as string[]) ?? [],
                    });
                    break;
                  case "error":
                    flush({ error: String(data.message ?? "Unknown error") });
                    break;
                  case "run_end":
                    flush({ stage: "done" });
                    activeAgentRunId = null;
                    return;
                }
              }
            }
          } catch (streamErr) {
            if (streamErr instanceof Error && streamErr.name === "AbortError") return;
            // Network drop — attempt reconnect
            if (reconnectAttempts < MAX_RECONNECT && !abort.signal.aborted) {
              reconnectAttempts++;
              const backoff = Math.min(1000 * reconnectAttempts, 8000);
              flush({ error: `Connection lost, reconnecting (${reconnectAttempts}/${MAX_RECONNECT})…` });
              await new Promise((r) => setTimeout(r, backoff));
              if (!abort.signal.aborted) await connectSSE();
            } else {
              flush({ error: "Connection lost. Click Retry to resume.", stage: "done" as AgentRun["stage"] });
            }
          }
        };

        // Register resume callback so approval/clarify buttons can reconnect the stream
        _resumeCallbacks.set(assistantMsgId, async (value: unknown) => {
          if (abort.signal.aborted) return;
          reconnectAttempts = 0;
          flush({ approvalRequest: null, error: null });
          await connectSSE(value);
        });

        await connectSSE();
        _resumeCallbacks.delete(assistantMsgId);
        return;
      }

      const result = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/chat",
        body: { root: session.rootPath, mode, prompt: effectivePrompt, modelId: effectiveModelId || undefined },
      });

      type ChatBody = {
        id?: string;
        mode?: string;
        status?: string;
        answer?: string;
        diff?: string;
        steps?: string[];
        pending?: Array<{ path: string; text: string }>;
        wroteFiles?: boolean;
        modelId?: string;
        contextBreakdown?: Record<string, number>;
        contextTotal?: number;
        numCtx?: number;
        changedFiles?: ChangedFile[];
        turnId?: string;
        error?: { message?: string };
      };

      const body = result.body as ChatBody;

      if (!result.ok) {
        store.updateMessage(sessionId, assistantMsgId, {
          thinking: false,
          error: body.error?.message ?? "The chat turn failed.",
        });
        return;
      }

      store.updateMessage(sessionId, assistantMsgId, {
        thinking: false,
        content: body.answer ?? "",
        status: body.status,
        modelId: body.modelId,
        steps: body.steps,
        diff: body.diff,
        pending: body.pending,
        contextBreakdown: body.contextBreakdown,
        contextTotal: body.contextTotal,
        numCtx: body.numCtx,
        changedFiles: body.changedFiles,
        turnId: body.turnId ?? body.id,
        id: body.id ?? assistantMsgId,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        // Already handled by handleStop
        return;
      }
      store.updateMessage(sessionId, assistantMsgId, {
        thinking: false,
        error: err instanceof Error ? err.message : "The request failed.",
      });
    } finally {
      activeAbort = null;
      setSending(false);
    }
  }

  async function handleApply(msg: ChatMessage): Promise<void> {
    if (!session) return;
    const sessionId = store.activeSessionId;
    if (!sessionId) return;
    try {
      const result = await getDesktop().backendRequest({
        method: "POST",
        path: `/api/v1/chat/${msg.id}/apply`,
        body: { approved: true },
      });
      const body = result.body as { status?: string; written?: string[] };
      store.updateMessage(sessionId, msg.id, {
        status: body.status ?? "applied",
        pending: [],
      });
    } catch (err) {
      store.updateMessage(sessionId, msg.id, {
        error: err instanceof Error ? err.message : "Apply failed.",
      });
    }
  }

  async function handleRevert(msg: ChatMessage): Promise<void> {
    if (!session) return;
    const sessionId = store.activeSessionId;
    if (!sessionId) return;
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: `/api/v1/chat/${msg.id}/revert`,
        body: {},
      });
      store.updateMessage(sessionId, msg.id, { status: "rejected", pending: [] });
    } catch (err) {
      store.updateMessage(sessionId, msg.id, {
        error: err instanceof Error ? err.message : "Revert failed.",
      });
    }
  }

  function handleDeleteMessage(msg: ChatMessage): void {
    const sessionId = store.activeSessionId;
    if (!sessionId) return;
    store.deleteMessage(sessionId, msg.id);
  }

  function handleRetry(): void {
    const sessionId = store.activeSessionId;
    if (!sessionId || !session) return;
    const msgs = store.activeSession()?.messages ?? [];
    const lastUser = [...msgs].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    // Remove the last assistant reply if present
    const lastAssistant = [...msgs].reverse().find((m) => m.role === "assistant");
    if (lastAssistant) store.deleteMessage(sessionId, lastAssistant.id);
    void handleSend(lastUser.content, lastUser.mode, lastUser.modelId ?? "");
  }

  function handleEditResend(msg: ChatMessage, newContent: string): void {
    const sessionId = store.activeSessionId;
    if (!sessionId || !session) return;
    // Remove this message and everything after it
    const msgs = store.activeSession()?.messages ?? [];
    const idx = msgs.findIndex((m) => m.id === msg.id);
    for (const m of msgs.slice(idx)) store.deleteMessage(sessionId, m.id);
    void handleSend(newContent, msg.mode, msg.modelId ?? "");
  }

  async function handleRestore(msg: ChatMessage): Promise<void> {
    if (!session) return;
    const sessionId = store.activeSessionId;
    if (!sessionId) return;
    // Restore all open buffers to their latest snapshot taken before this message
    const rootId = session.rootId;
    const buffers = useEditorStore.getState().buffers;
    for (const relativePath of Object.keys(buffers)) {
      try {
        const snapshots = await getDesktop().listSnapshots(rootId, relativePath);
        // Find the snapshot closest to (but not after) this message's createdAt
        const target = snapshots.find((s) => new Date(s.savedAt).getTime() <= msg.createdAt);
        if (target) {
          const restored = await getDesktop().restoreSnapshot(rootId, target.id);
          useEditorStore.getState().remember(restored);
        }
      } catch {
        // ignore files with no snapshots
      }
    }
    store.updateMessage(sessionId, msg.id, { status: "checkpoint-restored" });
  }

  return (
    <div data-testid="chat-panel" className="flex h-full min-h-0 flex-col bg-sidebar">
      {/* Session tabs */}
      <SessionTabs
        sessions={projectSessions}
        activeId={store.activeSessionId}
        onSelect={store.setActiveSession}
        onNew={() => store.newSession(currentRootPath)}
        onDelete={store.deleteSession}
        onRename={store.renameSession}
      />

      {/* Changed files bar */}
      <ChangedFilesBar files={changedFiles} sessionId={store.activeSessionId} />

      {/* Live context meter from last assistant message */}
      {(() => {
        const msgs = activeSession?.messages ?? [];
        const last = [...msgs].reverse().find((m) => m.role === "assistant" && m.contextBreakdown);
        if (!last?.contextBreakdown) return null;
        return <ContextMeter breakdown={last.contextBreakdown} numCtx={last.numCtx ?? 0} />;
      })()}

      {/* Thread */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        {!session && (
          <p className="text-xs text-muted">Open a folder to start chatting.</p>
        )}
        {activeSession && activeSession.messages.length > 0 && (
          <div className="flex justify-end">
            <button
              type="button"
              className="text-[10px] text-faint hover:text-danger"
              onClick={() => { if (window.confirm("Clear all chats for this project?")) store.clearAllSessions(); }}
            >
              Clear all chats
            </button>
          </div>
        )}
        {activeSession?.messages.map((msg, idx) => {
          const msgs = activeSession.messages;
          const isLastUser = msg.role === "user" && idx === msgs.map((m, i) => m.role === "user" ? i : -1).filter((i) => i >= 0).at(-1);
          return (
            <MessageBubble
              key={msg.id}
              message={msg}
              sessionId={activeSession.id}
              onApply={handleApply}
              onRevert={handleRevert}
              onRestore={handleRestore}
              onDelete={handleDeleteMessage}
              onRetry={isLastUser ? handleRetry : undefined}
              onEdit={isLastUser ? (content) => handleEditResend(msg, content) : undefined}
              isLast={isLastUser}
            />
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      <Composer onSend={handleSend} onStop={handleStop} sending={sending} disabled={sending || !session} />
    </div>
  );
}
