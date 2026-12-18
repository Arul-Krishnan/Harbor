import { useEffect, useRef, useState } from "react";
import type { GitBranch, GitCommit, GitFileChange, GitStatus } from "@harbor/contracts";
import { getDesktop } from "../../desktop/bridge";
import { useEditorStore } from "../../store/editor-store";
import { useWorkspaceStore } from "../../store/workspace-store";
import { cn } from "../../lib/format";

// ── Status badge ──────────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, string> = {
  M: "bg-yellow-500/20 text-yellow-700",
  A: "bg-green-600/20 text-green-700",
  D: "bg-red-500/20 text-red-600",
  U: "bg-blue-500/20 text-blue-600",
  R: "bg-purple-500/20 text-purple-700",
  "?": "bg-line text-faint",
};

function StatusBadge({ code }: { code: string }) {
  const letter = code[0]?.toUpperCase() ?? "?";
  return (
    <span className={cn("shrink-0 rounded px-1 text-[9px] font-bold", STATUS_COLORS[letter] ?? STATUS_COLORS["?"])}>
      {letter}
    </span>
  );
}

// ── File row ──────────────────────────────────────────────────────────────────

function FileRow({
  file,
  staged,
  onOpen,
  onToggle,
  onDiscard,
}: {
  file: GitFileChange;
  staged: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onDiscard?: () => void;
}) {
  const parts = file.path.split("/");
  const name = parts.pop() ?? file.path;
  const dir = parts.join("/");

  return (
    <div className="group flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] hover:bg-hover">
      <StatusBadge code={file.code ?? (staged ? "M" : "?")} />
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={onOpen}
        title={file.path}
      >
        <span className="font-medium text-ink">{name}</span>
        {dir && <span className="ml-1 text-faint">{dir}</span>}
      </button>
      <div className="flex shrink-0 gap-0.5 opacity-0 group-hover:opacity-100">
        <button
          type="button"
          title="Open diff"
          className="rounded px-1 py-0.5 text-faint hover:text-ink"
          onClick={onOpen}
        >
          ⊞
        </button>
        <button
          type="button"
          title={staged ? "Unstage" : "Stage"}
          className="rounded px-1 py-0.5 text-faint hover:text-ink"
          onClick={onToggle}
        >
          {staged ? "−" : "+"}
        </button>
        {!staged && onDiscard && (
          <button
            type="button"
            title="Discard changes"
            className="rounded px-1 py-0.5 text-faint hover:text-danger"
            onClick={onDiscard}
          >
            ↺
          </button>
        )}
      </div>
    </div>
  );
}

// ── Collapsible section ───────────────────────────────────────────────────────

function Section({
  title,
  count,
  children,
  defaultOpen = true,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mt-2">
      <button
        type="button"
        className="flex w-full items-center gap-1 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted hover:text-ink"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{open ? "▾" : "▸"}</span>
        <span>{title}</span>
        <span className="ml-1 rounded bg-line px-1 text-[9px]">{count}</span>
      </button>
      {open && <div className="mt-0.5">{children}</div>}
    </div>
  );
}

// ── Branch switcher ───────────────────────────────────────────────────────────

function BranchSwitcher({
  current,
  branches,
  onSwitch,
  onCreateBranch,
}: {
  current: string;
  branches: GitBranch[];
  onSwitch: (name: string) => void;
  onCreateBranch: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [newBranch, setNewBranch] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 text-[11px] hover:border-accent"
        onClick={() => setOpen((v) => !v)}
        title="Switch branch"
      >
        <span className="text-accent">⎇</span>
        <span className="max-w-28 truncate font-medium">{current}</span>
        <span className="text-faint">▾</span>
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-56 rounded border border-line bg-editor shadow-[var(--hb-shadow)]">
          <div className="max-h-40 overflow-y-auto">
            {branches.map((b) => (
              <button
                key={b.name}
                type="button"
                className={cn(
                  "flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] hover:bg-hover",
                  b.current && "font-semibold text-accent",
                )}
                onClick={() => { onSwitch(b.name); setOpen(false); }}
              >
                {b.current ? "● " : "  "}{b.name}
              </button>
            ))}
          </div>
          <div className="border-t border-line p-1.5">
            <div className="flex gap-1">
              <input
                className="h-6 min-w-0 flex-1 rounded border border-line bg-canvas px-2 text-[11px]"
                placeholder="New branch…"
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newBranch.trim()) {
                    onCreateBranch(newBranch.trim());
                    setNewBranch("");
                    setOpen(false);
                  }
                }}
              />
              <button
                type="button"
                className="rounded bg-accent px-2 py-0.5 text-[10px] text-accent-ink disabled:opacity-40"
                disabled={!newBranch.trim()}
                onClick={() => { onCreateBranch(newBranch.trim()); setNewBranch(""); setOpen(false); }}
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Discard confirmation dialog ───────────────────────────────────────────────

function DiscardDialog({
  path,
  onConfirm,
  onCancel,
}: {
  path: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/40">
      <div className="w-72 rounded-lg border border-line bg-editor p-4 text-sm shadow-[var(--hb-shadow)]">
        <p className="font-medium">Discard changes to <span className="font-mono text-accent">{path.split("/").pop()}</span>?</p>
        <p className="mt-1 text-[11px] text-muted">This cannot be undone.</p>
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" className="rounded border border-line px-2 py-1 text-xs hover:text-ink" onClick={onCancel}>Cancel</button>
          <button type="button" className="rounded bg-danger px-2 py-1 text-xs text-white" onClick={onConfirm}>Discard</button>
        </div>
      </div>
    </div>
  );
}

// ── Main SourceControlView ────────────────────────────────────────────────────

export function SourceControlView() {
  const session = useWorkspaceStore((state) => state.session);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [log, setLog] = useState<GitCommit[]>([]);
  const [network, setNetwork] = useState<"pull" | "push" | null>(null);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [discardTarget, setDiscardTarget] = useState<GitFileChange | null>(null);
  const [committing, setCommitting] = useState(false);

  async function refresh(): Promise<void> {
    if (!session) return;
    setLoading(true);
    try {
      const next = await getDesktop().gitStatus(session.rootId);
      setStatus(next);
      if (next.available) {
        const [br, lg] = await Promise.all([
          getDesktop().gitBranches(session.rootId),
          getDesktop().gitLog(session.rootId),
        ]);
        setBranches(br);
        setLog(lg);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Git failed.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  async function generateCommitMessage(): Promise<void> {
    if (!session) return;
    setAiGenerating(true);
    try {
      const staged = (status?.files ?? []).filter((f) => f.staged);
      const diffs = await Promise.all(
        staged.slice(0, 5).map((f) =>
          getDesktop().gitDiff(session.rootId, f.path, true).catch(() => ""),
        ),
      );
      const combined = diffs.join("\n").slice(0, 6000);
      const result = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/git/commit-message",
        body: { diff: combined },
      });
      const body = result.body as { subject?: string; body?: string };
      const subject = body.subject ?? "";
      const detail = body.body ?? "";
      setMessage(detail ? `${subject}\n\n${detail}` : subject);
    } catch { /* ignore */ } finally {
      setAiGenerating(false);
    }
  }

  async function commit(): Promise<void> {
    if (!session || !message.trim()) return;
    setCommitting(true);
    try {
      await getDesktop().gitCommit(session.rootId, message);
      setMessage("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Commit failed.");
    } finally {
      setCommitting(false);
    }
  }

  async function toggle(file: GitFileChange, stage: boolean): Promise<void> {
    if (!session) return;
    await getDesktop().gitStage(session.rootId, file.path, stage);
    await refresh();
  }

  async function discard(file: GitFileChange): Promise<void> {
    if (!session) return;
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/git/discard",
        body: { rootId: session.rootId, path: file.path },
      });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Discard failed.");
    }
  }

  async function openDiff(file: GitFileChange, staged: boolean): Promise<void> {
    if (!session) return;
    const original = staged
      ? await getDesktop().gitDiff(session.rootId, file.path, true)
      : await getDesktop().gitHeadFile(session.rootId, file.path);
    if (!staged) {
      await useEditorStore.getState().openFile(session.rootId, file.path);
      useEditorStore.getState().setDiff(original);
    } else {
      useEditorStore.getState().setNotice(original || "No staged diff.");
    }
  }

  async function initRepo(): Promise<void> {
    if (!session) return;
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/git/init",
        body: { rootId: session.rootId },
      });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Init failed.");
    }
  }

  if (!session) {
    return <p className="px-3 py-4 text-sm text-muted">Open a folder. Git is not required.</p>;
  }
  if (!status) {
    return <p className="px-3 py-4 text-sm text-muted">Reading Git status…</p>;
  }

  if (!status.available) {
    return (
      <div className="flex min-h-0 flex-1 flex-col px-3 py-4" data-testid="source-control">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Source Control</h2>
        <p className="mt-3 text-sm leading-6 text-muted">{status.detail}</p>
        <button
          type="button"
          className="mt-3 w-fit rounded bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink"
          onClick={() => void initRepo()}
        >
          Initialize Repository
        </button>
      </div>
    );
  }

  const staged = status.files.filter((f) => f.staged);
  const unstaged = status.files.filter((f) => f.unstaged && !f.staged);
  const untracked = status.files.filter((f) => !f.staged && !f.unstaged && f.code === "?");
  const canCommit = staged.length > 0 && message.trim().length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="source-control">
      {/* Header bar */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
        <BranchSwitcher
          current={status.branch ?? "(detached)"}
          branches={branches}
          onSwitch={(name) => void getDesktop().gitSwitch(session.rootId, name).then(refresh)}
          onCreateBranch={(name) => void getDesktop().gitCreateBranch(session.rootId, name).then(refresh)}
        />
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            title="Refresh"
            className="rounded p-1 text-faint hover:text-ink disabled:opacity-40"
            disabled={loading}
            onClick={() => void refresh()}
          >
            {loading ? <span className="inline-block animate-spin">↻</span> : "↻"}
          </button>
          <button
            type="button"
            title="Pull"
            className="rounded p-1 text-faint hover:text-ink"
            onClick={() => setNetwork("pull")}
          >
            ↓
          </button>
          <button
            type="button"
            title="Push"
            className="rounded p-1 text-faint hover:text-ink"
            onClick={() => setNetwork("push")}
          >
            ↑
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3">
        {error && (
          <p className="mt-1 rounded border border-danger/30 bg-danger/5 px-2 py-1 text-[10px] text-danger">
            {error}
            <button type="button" className="ml-2 text-faint hover:text-ink" onClick={() => setError(null)}>×</button>
          </p>
        )}

        {/* Commit box */}
        <div className="mt-2">
          <textarea
            data-testid="commit-message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void commit(); }}
            placeholder="Commit message (Ctrl+Enter to commit)"
            className="h-16 w-full resize-none rounded border border-line bg-editor px-2 py-1 text-[11px] focus:border-accent"
          />
          <div className="mt-1 flex gap-1">
            <button
              type="button"
              className="rounded border border-line px-2 py-0.5 text-[10px] hover:text-ink disabled:opacity-40"
              disabled={aiGenerating}
              onClick={() => void generateCommitMessage()}
            >
              {aiGenerating ? "Generating…" : "✦ AI message"}
            </button>
            <button
              type="button"
              data-testid="commit-button"
              className="ml-auto rounded bg-accent px-3 py-0.5 text-[10px] font-medium text-accent-ink disabled:opacity-40"
              disabled={!canCommit || committing}
              title={!canCommit ? (staged.length === 0 ? "Stage files first" : "Enter a commit message") : "Commit staged changes"}
              onClick={() => void commit()}
            >
              {committing ? "Committing…" : "Commit"}
            </button>
          </div>
        </div>

        {/* Staged changes */}
        {staged.length > 0 && (
          <Section title="Staged Changes" count={staged.length}>
            {staged.map((f) => (
              <FileRow
                key={`staged-${f.path}`}
                file={f}
                staged
                onOpen={() => void openDiff(f, true)}
                onToggle={() => void toggle(f, false)}
              />
            ))}
          </Section>
        )}

        {/* Unstaged changes */}
        {unstaged.length > 0 && (
          <Section title="Changes" count={unstaged.length}>
            {unstaged.map((f) => (
              <FileRow
                key={`unstaged-${f.path}`}
                file={f}
                staged={false}
                onOpen={() => void openDiff(f, false)}
                onToggle={() => void toggle(f, true)}
                onDiscard={() => setDiscardTarget(f)}
              />
            ))}
          </Section>
        )}

        {/* Untracked files */}
        {untracked.length > 0 && (
          <Section title="Untracked Files" count={untracked.length} defaultOpen={false}>
            {untracked.map((f) => (
              <FileRow
                key={`untracked-${f.path}`}
                file={f}
                staged={false}
                onOpen={() => void useEditorStore.getState().openFile(session.rootId, f.path)}
                onToggle={() => void toggle(f, true)}
              />
            ))}
          </Section>
        )}

        {/* History */}
        {log.length > 0 && (
          <Section title="History" count={log.length} defaultOpen={false}>
            {log.slice(0, 20).map((c) => (
              <div key={c.hash} className="px-1 py-0.5 text-[10px]">
                <span className="font-mono text-faint">{c.hash.slice(0, 7)}</span>
                <span className="ml-1.5 text-muted">{c.subject}</span>
              </div>
            ))}
          </Section>
        )}
      </div>

      {/* Network confirmation dialog */}
      {network && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/40">
          <div className="w-72 rounded-lg border border-line bg-editor p-4 text-sm shadow-[var(--hb-shadow)]">
            <p className="font-medium">{network === "pull" ? "Pull" : "Push"} from remote?</p>
            <p className="mt-1 text-[11px] text-muted">Harbor will contact the remote. Confirm to proceed.</p>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => setNetwork(null)}>Cancel</button>
              <button
                type="button"
                className="rounded bg-accent px-2 py-1 text-xs text-accent-ink"
                onClick={() => {
                  const action = network === "pull"
                    ? getDesktop().gitPull(session.rootId, true)
                    : getDesktop().gitPush(session.rootId, true);
                  void action.then(refresh).catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed.")).finally(() => setNetwork(null));
                }}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discard confirmation */}
      {discardTarget && (
        <DiscardDialog
          path={discardTarget.path}
          onConfirm={() => { void discard(discardTarget); setDiscardTarget(null); }}
          onCancel={() => setDiscardTarget(null)}
        />
      )}
    </div>
  );
}
