import { useEffect, useState } from "react";
import type { GitBranch, GitCommit, GitFileChange, GitStatus } from "@harbor/contracts";
import { getDesktop } from "../../desktop/bridge";
import { useEditorStore } from "../../store/editor-store";
import { useWorkspaceStore } from "../../store/workspace-store";

export function SourceControlView() {
  const session = useWorkspaceStore((state) => state.session);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [log, setLog] = useState<GitCommit[]>([]);
  const [branchName, setBranchName] = useState("");
  const [network, setNetwork] = useState<"pull" | "push" | null>(null);
  const [aiGenerating, setAiGenerating] = useState(false);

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
    } catch {
      // ignore
    } finally {
      setAiGenerating(false);
    }
  }

  async function refresh(): Promise<void> {
    if (!session) return;
    const next = await getDesktop().gitStatus(session.rootId);
    setStatus(next);
    if (next.available) {
      setBranches(await getDesktop().gitBranches(session.rootId));
      setLog(await getDesktop().gitLog(session.rootId));
    }
  }

  useEffect(() => {
    void refresh().catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Git failed."));
    // Refresh when the open folder changes. The function closes over that session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  if (!session) return <p className="px-3 py-4 text-sm text-muted">Open a folder. Git is not required.</p>;
  if (!status) return <p className="px-3 py-4 text-sm text-muted">Reading Git status…</p>;
  if (!status.available) {
    return (
      <div className="px-3 py-4">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Source Control</h2>
        <p className="mt-3 text-sm leading-6">{status.detail}</p>
      </div>
    );
  }

  const staged = status.files.filter((file) => file.staged);
  const unstaged = status.files.filter((file) => file.unstaged);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-3 py-3 text-sm" data-testid="source-control">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Source Control</h2>
      <p className="mt-2 text-xs text-muted">Branch {status.branch}. Git is optional.</p>
      <textarea
        data-testid="commit-message"
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        placeholder="Commit message"
        className="mt-3 h-16 rounded border border-line bg-editor px-2 py-1 text-xs"
      />
      <div className="mt-2 flex gap-1">
        <button
          type="button"
          className="rounded border border-line px-2 py-0.5 text-xs"
          disabled={aiGenerating}
          onClick={() => void generateCommitMessage()}
        >
          {aiGenerating ? "Generating…" : "✦ AI message"}
        </button>
        <button
          type="button"
          className="rounded border border-line px-2 py-0.5 text-xs"
          onClick={() => {
            void getDesktop()
              .gitCommit(session.rootId, message)
              .then(() => {
                setMessage("");
                return refresh();
              })
              .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Commit failed."));
          }}
        >
          Commit
        </button>
      </div>
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
      <ChangeList title="Staged" files={staged} onOpen={(file) => void openDiff(session.rootId, file, true)} onToggle={(file) => void toggle(session.rootId, file, false)} />
      <ChangeList title="Changes" files={unstaged} onOpen={(file) => void openDiff(session.rootId, file, false)} onToggle={(file) => void toggle(session.rootId, file, true)} />
      <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Branches</h3>
      <ul className="mt-1">
        {branches.map((branch) => (
          <li key={branch.name}>
            <button type="button" className="text-xs" onClick={() => void getDesktop().gitSwitch(session.rootId, branch.name).then(refresh)}>
              {branch.current ? "● " : ""}
              {branch.name}
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex gap-1">
        <input value={branchName} onChange={(event) => setBranchName(event.target.value)} placeholder="New branch" className="h-7 flex-1 rounded border border-line bg-editor px-2 text-xs" />
        <button type="button" className="text-xs" onClick={() => void getDesktop().gitCreateBranch(session.rootId, branchName).then(refresh)}>
          Create
        </button>
      </div>
      <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">History</h3>
      <ul className="mt-1">
        {log.map((commit) => (
          <li key={commit.hash} className="truncate text-xs text-muted">
            {commit.hash.slice(0, 7)} {commit.subject}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex gap-2">
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => setNetwork("pull")}>
          Pull
        </button>
        <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => setNetwork("push")}>
          Push
        </button>
      </div>
      {network ? (
        <dialog open className="mt-2 rounded border border-line bg-editor p-3 text-xs">
          <p>{network === "pull" ? "Pull" : "Push"} contacts the remote. Harbor will not do that unless you confirm.</p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setNetwork(null)}>Cancel</button>
            <button
              type="button"
              onClick={() => {
                const action = network === "pull" ? getDesktop().gitPull(session.rootId, true) : getDesktop().gitPush(session.rootId, true);
                void action
                  .then(() => refresh())
                  .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Git network action failed."))
                  .finally(() => setNetwork(null));
              }}
            >
              Confirm
            </button>
          </div>
        </dialog>
      ) : null}
    </div>
  );

  async function toggle(rootId: string, file: GitFileChange, stage: boolean): Promise<void> {
    await getDesktop().gitStage(rootId, file.path, stage);
    await refresh();
  }
}

function ChangeList({
  title,
  files,
  onOpen,
  onToggle,
}: {
  title: string;
  files: GitFileChange[];
  onOpen: (file: GitFileChange) => void;
  onToggle: (file: GitFileChange) => void;
}) {
  return (
    <section className="mt-3">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{title}</h3>
      {files.length === 0 ? <p className="text-xs text-faint">None</p> : null}
      <ul>
        {files.map((file) => (
          <li key={`${title}-${file.path}`} className="flex items-center justify-between gap-2 py-0.5 text-xs">
            <button type="button" className="truncate text-left" onClick={() => onOpen(file)}>
              {file.path}
            </button>
            <button type="button" onClick={() => onToggle(file)}>
              {title === "Staged" ? "Unstage" : "Stage"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function openDiff(rootId: string, file: GitFileChange, staged: boolean): Promise<void> {
  const original = staged ? await getDesktop().gitDiff(rootId, file.path, true) : await getDesktop().gitHeadFile(rootId, file.path);
  if (!staged) {
    await useEditorStore.getState().openFile(rootId, file.path);
    useEditorStore.getState().setDiff(original);
    return;
  }
  useEditorStore.getState().setNotice(original || "No staged diff.");
}
