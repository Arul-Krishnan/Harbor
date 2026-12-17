import { useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { useWorkspaceStore } from "../../store/workspace-store";
import { TeamRunView } from "./TeamRunView";
import { cn } from "../../lib/format";

type WorkflowBody = {
  id?: string;
  status?: string;
  approvalPrompt?: string;
  context?: { plan?: unknown; design?: unknown; patch?: unknown };
  error?: { message?: string };
};

type BgJob = {
  id: string;
  status: string;
  prompt: string;
  worktree: string | null;
  error?: string | null;
  result?: { diff?: string } | null;
};

const sampleAgent = (id: string) => ({
  id,
  name: id,
  role: id,
  description: "Local sample agent for the open folder.",
  systemPrompt: "Stay on this computer. Do not call a cloud model.",
  modelAssignment: { mode: "catalog", modelIds: [] },
  tools: ["read"],
  skills: [],
  permissions: {
    readFiles: true,
    proposePatches: true,
    runSandboxedCommands: false,
    network: false,
    approveOwnChanges: false,
  },
  timeoutMs: 5000,
  maxRetries: 0,
  tokenBudget: 1000,
  outputSchema: { type: "object" },
});

type Tab = "workflows" | "team" | "background";

export function AgentsView() {
  const session = useWorkspaceStore((state) => state.session);
  const [tab, setTab] = useState<Tab>("team");
  const [names, setNames] = useState<string[]>([]);
  const [status, setStatus] = useState("No workflow yet.");
  const [taskId, setTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState("");
  const [design, setDesign] = useState("");
  const [patch, setPatch] = useState("");
  const [bgPrompt, setBgPrompt] = useState("");
  const [bgJobs, setBgJobs] = useState<BgJob[]>([]);
  const [bgLoading, setBgLoading] = useState(false);

  async function startBgAgent(): Promise<void> {
    if (!session || !bgPrompt.trim()) return;
    setBgLoading(true);
    try {
      const result = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/background-agents",
        body: { root: session.rootPath, prompt: bgPrompt, modelId: "" },
      });
      const body = result.body as BgJob;
      setBgJobs((prev) => [body, ...prev]);
      setBgPrompt("");
      const poll = setInterval(() => {
        void getDesktop().backendRequest({ method: "GET", path: `/api/v1/background-agents/${body.id}` })
          .then((r) => {
            const j = r.body as BgJob;
            setBgJobs((prev) => prev.map((x) => x.id === j.id ? j : x));
            if (j.status === "done" || j.status === "error") clearInterval(poll);
          })
          .catch(() => clearInterval(poll));
      }, 2000);
      setTimeout(() => clearInterval(poll), 10 * 60 * 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Background agent failed.");
    } finally {
      setBgLoading(false);
    }
  }

  async function deleteBgJob(id: string): Promise<void> {
    await getDesktop().backendRequest({ method: "DELETE", path: `/api/v1/background-agents/${id}`, body: {} }).catch(() => undefined);
    setBgJobs((prev) => prev.filter((j) => j.id !== id));
  }

  async function register(): Promise<void> {
    const desktop = getDesktop();
    for (const id of ["planner", "writer"]) {
      const result = await desktop.backendRequest({ method: "POST", path: "/api/v1/agents", body: sampleAgent(id) });
      if (!result.ok) { setError("The agent was rejected."); return; }
    }
    setNames(["planner", "writer"]);
    setError(null);
  }

  async function run(): Promise<void> {
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: "/api/v1/workflows/run",
      body: {
        workflowId: "notes",
        context: { folder: session?.name ?? "folder" },
        steps: [
          { id: "plan", kind: "agent", agentId: "planner" },
          { id: "pair", kind: "parallel", agentIds: ["planner", "writer"] },
          { id: "choose", kind: "condition", whenKey: "continue", then: "approve", else: "end" },
          { id: "approve", kind: "approval", prompt: "Accept the notes plan?" },
        ],
      },
    });
    const body = result.body as WorkflowBody;
    if (!result.ok) { setError(body.error?.message ?? "The workflow did not start."); return; }
    show(body);
  }

  async function runDevelopment(): Promise<void> {
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: "/api/v1/workflows/development",
      body: { context: { folder: session?.name ?? "folder" } },
    });
    const body = result.body as WorkflowBody;
    if (!result.ok) { setError(body.error?.message ?? "The development workflow did not start."); return; }
    show(body);
  }

  function show(body: WorkflowBody): void {
    const context = body.context ?? {};
    setTaskId(body.id ?? null);
    setStatus(`${body.status ?? "unknown"}${body.approvalPrompt ? `: ${body.approvalPrompt}` : ""}`);
    setPlan(typeof context.plan === "string" ? context.plan : "");
    setDesign(typeof context.design === "string" ? context.design : "");
    setPatch(typeof context.patch === "string" ? context.patch : "");
    setError(null);
  }

  async function approve(approved: boolean): Promise<void> {
    if (!taskId) return;
    const result = await getDesktop().backendRequest({
      method: "POST",
      path: `/api/v1/workflows/${taskId}/resume`,
      body: { approved },
    });
    const body = result.body as { status?: string };
    setStatus(body.status ?? "unknown");
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "team", label: "Team Run" },
    { id: "workflows", label: "Workflows" },
    { id: "background", label: "Background" },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm" data-testid="agents-view">
      {/* Tab bar */}
      <div className="flex shrink-0 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={cn("px-3 py-2 text-xs", tab === t.id ? "border-b-2 border-accent text-ink" : "text-muted hover:text-ink")}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "team" && <TeamRunView />}

      {tab === "workflows" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto px-3 py-3">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Workflows</h2>
          <p className="mt-2 text-xs leading-5 text-muted">
            Workflows call the local provider. Unit tests use the fake provider.
          </p>
          <button type="button" className="mt-3 rounded border border-line px-2 py-1 text-xs" onClick={() => void register()}>
            Register sample agents
          </button>
          <ul className="mt-2 text-xs">{names.map((name) => <li key={name}>{name}</li>)}</ul>
          <button type="button" className="mt-2 rounded border border-line px-2 py-1 text-xs" onClick={() => void run()}>
            Run notes workflow
          </button>
          <button type="button" className="mt-2 rounded border border-line px-2 py-1 text-xs" onClick={() => void runDevelopment()}>
            Plan the open folder
          </button>
          <p className="mt-3 text-xs" data-testid="workflow-status">{status}</p>
          {plan ? <p className="mt-2 text-xs" data-testid="workflow-plan">{plan}</p> : null}
          {design ? <p className="mt-1 text-xs" data-testid="workflow-design">{design}</p> : null}
          {patch ? <pre className="mt-1 overflow-auto text-xs" data-testid="workflow-patch">{patch}</pre> : null}
          {status.startsWith("waiting-approval") ? (
            <div className="mt-2 flex gap-2">
              <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => void approve(true)}>Approve</button>
              <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => void approve(false)}>Reject</button>
            </div>
          ) : null}
          {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
        </div>
      )}

      {tab === "background" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto px-3 py-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Background agents (worktree)</h3>
          <p className="mt-1 text-xs text-muted">Runs in a separate git worktree. Git must be available.</p>
          <div className="mt-2 flex gap-1">
            <input
              aria-label="Background agent prompt"
              className="h-7 min-w-0 flex-1 rounded border border-line bg-editor px-2 text-xs"
              placeholder="Describe the task…"
              value={bgPrompt}
              onChange={(e) => setBgPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void startBgAgent(); }}
              disabled={bgLoading || !session}
            />
            <button
              type="button"
              className="rounded border border-line px-2 py-1 text-xs disabled:opacity-40"
              onClick={() => void startBgAgent()}
              disabled={bgLoading || !bgPrompt.trim() || !session}
            >
              {bgLoading ? "…" : "Run"}
            </button>
          </div>
          {bgJobs.length > 0 && (
            <ul className="mt-2 space-y-1">
              {bgJobs.map((job) => (
                <li key={job.id} className="rounded border border-line p-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-mono text-[10px] ${job.status === "error" ? "text-danger" : job.status === "done" ? "text-green-400" : "text-muted"}`}>
                      {job.status}
                    </span>
                    <button type="button" className="text-faint hover:text-danger" onClick={() => void deleteBgJob(job.id)}>×</button>
                  </div>
                  <p className="mt-0.5 truncate text-faint">{job.prompt}</p>
                  {job.worktree && <p className="mt-0.5 font-mono text-[10px] text-faint truncate">{job.worktree}</p>}
                  {job.error && <p className="mt-0.5 text-danger">{job.error}</p>}
                  {job.result?.diff && (
                    <pre className="mt-1 max-h-24 overflow-auto font-mono text-[10px]">{job.result.diff}</pre>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
