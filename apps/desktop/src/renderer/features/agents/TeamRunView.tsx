import { useEffect, useRef, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { useWorkspaceStore } from "../../store/workspace-store";
import { cn } from "../../lib/format";

interface SubagentResult {
  agentId: string;
  status: "running" | "done" | "failed" | "stopped";
  summary: string;
  filesChanged: string[];
  evidence: string;
  promptTokens: number;
  completionTokens: number;
  runtimeMs: number;
  error?: string | null;
}

interface TeamRunStep {
  id: string;
  kind: "sequential" | "parallel" | "reviewer-loop" | "debate";
  agentIds: string[];
  botIds: string[];
  maxRounds: number;
  description: string;
}

interface SavedWorkflow {
  id: string;
  name: string;
  description: string;
  steps: TeamRunStep[];
  updatedAt?: string;
}

interface LiveStep {
  stepId: string;
  kind: string;
  status: "pending" | "running" | "done" | "failed" | "skipped" | "max-rounds-reached";
  round?: number;
  error?: string;
}

interface LiveSubagent {
  agentId: string;
  status: "running" | "done" | "failed";
  runtimeMs?: number;
  error?: string;
}

interface PreflightCheck {
  agentId: string;
  role: string;
  resolvedTag: string | null;
  ok: boolean;
  notice: string | null;
}

const PRESET_WORKFLOWS: SavedWorkflow[] = [
  {
    id: "feature-pipeline",
    name: "Feature: Plan → Code → Test → Review",
    description: "Full feature development pipeline",
    steps: [
      { id: "plan", kind: "sequential", agentIds: [], botIds: ["architect"], maxRounds: 1, description: "Plan the feature" },
      { id: "code", kind: "sequential", agentIds: [], botIds: ["coder"], maxRounds: 1, description: "Implement the feature" },
      { id: "test", kind: "sequential", agentIds: [], botIds: ["test-writer"], maxRounds: 1, description: "Write tests" },
      { id: "review", kind: "reviewer-loop", agentIds: [], botIds: ["coder", "reviewer"], maxRounds: 2, description: "Review until approved" },
    ],
  },
  {
    id: "security-audit",
    name: "Security Audit + Fix",
    description: "Audit then fix security issues",
    steps: [
      { id: "audit", kind: "sequential", agentIds: [], botIds: ["security-auditor"], maxRounds: 1, description: "Audit for vulnerabilities" },
      { id: "fix", kind: "sequential", agentIds: [], botIds: ["coder"], maxRounds: 1, description: "Fix found issues" },
    ],
  },
  {
    id: "debate-architecture",
    name: "Architecture Debate",
    description: "Two architects debate the best approach",
    steps: [
      { id: "debate", kind: "debate", agentIds: [], botIds: ["architect", "architect"], maxRounds: 1, description: "Debate architecture options" },
    ],
  },
];

function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    running: "bg-accent/20 text-accent animate-pulse",
    done: "bg-green-500/20 text-green-400",
    failed: "bg-danger/20 text-danger",
    stopped: "bg-warning/20 text-warning",
    pending: "bg-line text-muted",
    skipped: "bg-line text-faint",
    "max-rounds-reached": "bg-warning/20 text-warning",
  };
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase", colors[status] ?? "bg-line text-muted")}>
      {status}
    </span>
  );
}

export function TeamRunView() {
  const session = useWorkspaceStore((s) => s.session);
  const [prompt, setPrompt] = useState("");
  const [selectedWorkflow, setSelectedWorkflow] = useState<SavedWorkflow | null>(null);
  const [savedWorkflows, setSavedWorkflows] = useState<SavedWorkflow[]>([]);
  const [running, setRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<LiveStep[]>([]);
  const [liveSubagents, setLiveSubagents] = useState<LiveSubagent[]>([]);
  const [results, setResults] = useState<SubagentResult[]>([]);
  const [summary, setSummary] = useState("");
  const [runStatus, setRunStatus] = useState<"idle" | "done" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);
  const [expandedAgent, setExpandedAgent] = useState<string | null>(null);
  const [newWorkflowName, setNewWorkflowName] = useState("");
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [preflight, setPreflight] = useState<PreflightCheck[] | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void loadWorkflows();
  }, []);

  // Run preflight whenever workflow changes
  useEffect(() => {
    if (selectedWorkflow) {
      void runPreflight(selectedWorkflow);
    } else {
      setPreflight(null);
    }
  }, [selectedWorkflow]);

  async function loadWorkflows(): Promise<void> {
    try {
      const r = await getDesktop().backendRequest({ method: "GET", path: "/api/v1/supervisor/workflows" });
      const body = r.body as { workflows?: SavedWorkflow[] };
      setSavedWorkflows(body.workflows ?? []);
    } catch { /* ignore */ }
  }

  async function runPreflight(wf: SavedWorkflow): Promise<void> {
    setPreflightLoading(true);
    try {
      const r = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/supervisor/preflight",
        body: { steps: wf.steps, modelId: "" },
      });
      const body = r.body as { ok: boolean; checks: PreflightCheck[] };
      setPreflight(body.checks ?? []);
    } catch {
      setPreflight(null);
    } finally {
      setPreflightLoading(false);
    }
  }

  const preflightOk = preflight === null || preflight.every((c) => c.ok);

  async function startRun(): Promise<void> {
    if (!prompt.trim() || !selectedWorkflow || !preflightOk) return;
    setRunning(true);
    setResults([]);
    setSummary("");
    setError(null);
    setRunStatus("idle");
    setLiveSteps(selectedWorkflow.steps.map((s) => ({ stepId: s.id, kind: s.kind, status: "pending" })));
    setLiveSubagents([]);

    const abort = new AbortController();
    abortRef.current = abort;

    try {
      const runtime = await getDesktop().getRuntime();
      const token = runtime.token ?? "";
      const resp = await fetch(runtime.backendUrl + "/api/v1/supervisor/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
          "Accept": "text/event-stream",
        },
        body: JSON.stringify({
          workflowId: selectedWorkflow.id,
          root: session?.rootPath ?? "",
          prompt,
          steps: selectedWorkflow.steps,
          modelId: "",
        }),
        signal: abort.signal,
      });

      if (!resp.ok) {
        setError(`HTTP ${resp.status}`);
        setRunStatus("failed");
        return;
      }

      const reader = resp.body?.getReader();
      if (!reader) return;
      const decoder = new TextDecoder();
      let buf = "";
      let event = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (line.startsWith("event: ")) { event = line.slice(7).trim(); continue; }
          if (!line.startsWith("data: ")) continue;
          let data: Record<string, unknown>;
          try { data = JSON.parse(line.slice(6)) as Record<string, unknown>; } catch { continue; }

          if (event === "team_start") {
            setRunId(String(data.runId ?? ""));
          } else if (event === "team_step") {
            const stepId = String(data.stepId ?? "");
            const status = String(data.status ?? "running") as LiveStep["status"];
            setLiveSteps((prev) => prev.map((s) =>
              s.stepId === stepId
                ? { ...s, status, round: typeof data.round === "number" ? data.round : s.round, error: typeof data.error === "string" ? data.error : s.error }
                : s
            ));
          } else if (event === "subagent_start") {
            const agentId = String(data.agentId ?? "");
            setLiveSubagents((prev) => {
              const exists = prev.find((a) => a.agentId === agentId);
              if (exists) return prev.map((a) => a.agentId === agentId ? { ...a, status: "running" } : a);
              return [...prev, { agentId, status: "running" }];
            });
          } else if (event === "subagent_done") {
            const agentId = String(data.agentId ?? "");
            const status = String(data.status ?? "done") as LiveSubagent["status"];
            setLiveSubagents((prev) => prev.map((a) =>
              a.agentId === agentId
                ? { ...a, status, runtimeMs: typeof data.runtimeMs === "number" ? data.runtimeMs : a.runtimeMs, error: typeof data.error === "string" ? data.error : a.error }
                : a
            ));
          } else if (event === "team_done") {
            const r = data.results as SubagentResult[] | undefined;
            setResults(r ?? []);
            setSummary(String(data.summary ?? ""));
            const st = String(data.status ?? "done");
            setRunStatus(st === "failed" ? "failed" : "done");
          } else if (event === "team_error") {
            setError(String(data.message ?? "Team run failed."));
            setRunStatus("failed");
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name !== "AbortError") {
        setError(err.message);
        setRunStatus("failed");
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  async function stopRun(): Promise<void> {
    abortRef.current?.abort();
    if (runId) {
      await getDesktop().backendRequest({
        method: "POST",
        path: `/api/v1/supervisor/run/${runId}/stop`,
        body: {},
      }).catch(() => undefined);
    }
    setRunning(false);
  }

  async function saveWorkflow(): Promise<void> {
    if (!selectedWorkflow || !newWorkflowName.trim()) return;
    const wf: SavedWorkflow = { ...selectedWorkflow, id: newWorkflowName.toLowerCase().replace(/\s+/g, "-"), name: newWorkflowName };
    await getDesktop().backendRequest({
      method: "PUT",
      path: `/api/v1/supervisor/workflows/${wf.id}`,
      body: wf,
    });
    setShowSaveDialog(false);
    setNewWorkflowName("");
    await loadWorkflows();
  }

  async function deleteWorkflow(id: string): Promise<void> {
    await getDesktop().backendRequest({ method: "DELETE", path: `/api/v1/supervisor/workflows/${id}`, body: {} });
    await loadWorkflows();
  }

  async function retrySubagent(agentId: string): Promise<void> {
    // Re-run the whole workflow for now (full retry)
    void startRun();
    void agentId;
  }

  const allWorkflows = [...PRESET_WORKFLOWS, ...savedWorkflows.filter((w) => !PRESET_WORKFLOWS.find((p) => p.id === w.id))];
  const anyFailed = results.some((r) => r.status === "failed") || runStatus === "failed";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-3 py-3 text-sm" data-testid="team-run-view">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Team Run</h2>
      <p className="mt-1 text-xs text-muted">Supervisor orchestrates subagents. Local models run one at a time (8 GB VRAM).</p>

      {/* Workflow picker */}
      <section className="mt-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Workflow</h3>
        <div className="mt-1.5 flex flex-col gap-1">
          {allWorkflows.map((wf) => (
            <div key={wf.id} className={cn("flex cursor-pointer items-center justify-between rounded border px-2 py-1.5 text-xs", selectedWorkflow?.id === wf.id ? "border-accent bg-accent/10" : "border-line hover:bg-hover")} onClick={() => setSelectedWorkflow(wf)}>
              <div>
                <span className="font-medium">{wf.name}</span>
                <span className="ml-2 text-faint">{wf.description}</span>
              </div>
              {!PRESET_WORKFLOWS.find((p) => p.id === wf.id) && (
                <button type="button" className="ml-2 text-faint hover:text-danger" onClick={(e) => { e.stopPropagation(); void deleteWorkflow(wf.id); }}>×</button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Preflight */}
      {selectedWorkflow && (
        <section className="mt-3" data-testid="preflight-list">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Preflight</h3>
          {preflightLoading && <p className="mt-1 text-xs text-faint">Checking models…</p>}
          {preflight && !preflightLoading && (
            <div className="mt-1.5 space-y-1">
              {preflight.map((c) => (
                <div key={c.agentId} className={cn("flex items-center gap-2 rounded border px-2 py-1 text-xs", c.ok ? "border-green-500/30 bg-green-500/5" : "border-danger/40 bg-danger/5")}>
                  <span className={cn("text-[10px] font-bold", c.ok ? "text-green-400" : "text-danger")}>{c.ok ? "✓" : "✗"}</span>
                  <span className="font-mono">{c.agentId}</span>
                  <span className="text-faint">{c.role}</span>
                  {c.resolvedTag && <span className="ml-auto font-mono text-[10px] text-faint">{c.resolvedTag}</span>}
                  {!c.ok && <span className="text-danger">{c.notice}</span>}
                  {c.ok && c.notice && <span className="text-warning text-[10px]">{c.notice}</span>}
                </div>
              ))}
              {!preflightOk && (
                <p className="mt-1 text-xs text-danger">Fix model issues before running. Download models from the Models tab.</p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Prompt */}
      <section className="mt-3">
        <textarea
          aria-label="Team run prompt"
          className="w-full resize-none rounded border border-line bg-canvas px-2 py-1.5 text-xs"
          rows={3}
          placeholder="Describe the task for the team…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={running}
        />
        <div className="mt-1.5 flex gap-2">
          {running ? (
            <button type="button" className="rounded bg-danger px-3 py-1 text-xs text-white" onClick={() => void stopRun()}>Stop</button>
          ) : (
            <button
              type="button"
              className="rounded bg-accent px-3 py-1 text-xs text-accent-ink disabled:opacity-40"
              disabled={!prompt.trim() || !selectedWorkflow || !preflightOk}
              onClick={() => void startRun()}
            >
              ▶ Run Team
            </button>
          )}
          {selectedWorkflow && !running && (
            <button type="button" className="rounded border border-line px-2 py-1 text-xs hover:text-ink" onClick={() => setShowSaveDialog(true)}>Save workflow…</button>
          )}
        </div>
      </section>

      {/* Save dialog */}
      {showSaveDialog && (
        <div className="mt-2 flex gap-2">
          <input
            autoFocus
            className="h-7 min-w-0 flex-1 rounded border border-line bg-canvas px-2 text-xs"
            placeholder="Workflow name…"
            value={newWorkflowName}
            onChange={(e) => setNewWorkflowName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void saveWorkflow(); if (e.key === "Escape") setShowSaveDialog(false); }}
          />
          <button type="button" className="rounded bg-accent px-2 py-1 text-xs text-accent-ink" onClick={() => void saveWorkflow()}>Save</button>
          <button type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => setShowSaveDialog(false)}>Cancel</button>
        </div>
      )}

      {/* Live timeline */}
      {(liveSteps.length > 0 || liveSubagents.length > 0) && (
        <section className="mt-4" data-testid="timeline">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Timeline</h3>
          <div className="mt-1.5 space-y-1">
            {liveSteps.map((step) => (
              <div key={step.stepId} className="flex items-center gap-2 rounded border border-line px-2 py-1 text-xs">
                <StatusBadge status={step.status} />
                <span className="font-mono text-faint">{step.stepId}</span>
                <span className="text-muted capitalize">{step.kind}</span>
                {step.round && <span className="text-faint">round {step.round}</span>}
                {step.error && <span className="ml-auto truncate text-danger text-[10px]">{step.error}</span>}
              </div>
            ))}
          </div>
          {liveSubagents.length > 0 && (
            <div className="mt-2 space-y-1">
              <p className="text-[10px] text-faint uppercase tracking-wide">Subagents</p>
              {liveSubagents.map((agent) => (
                <div key={agent.agentId} className="flex items-center gap-2 rounded border border-line px-2 py-1 text-xs">
                  <StatusBadge status={agent.status} />
                  <span className="font-mono">{agent.agentId}</span>
                  {/* Show resolved model from preflight */}
                  {preflight?.find((c) => c.agentId === agent.agentId)?.resolvedTag && (
                    <span className="text-[10px] text-faint font-mono">
                      {preflight.find((c) => c.agentId === agent.agentId)?.resolvedTag}
                    </span>
                  )}
                  {agent.runtimeMs != null && <span className="text-faint">{(agent.runtimeMs / 1000).toFixed(1)}s</span>}
                  {agent.error && <span className="text-danger truncate">{agent.error}</span>}
                  {agent.status === "failed" && (
                    <button
                      type="button"
                      className="ml-auto rounded border border-line px-1.5 py-0.5 text-[10px] hover:bg-hover"
                      onClick={() => void retrySubagent(agent.agentId)}
                    >
                      Retry
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Results */}
      {results.length > 0 && (
        <section className="mt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Results</h3>
          {summary && (
            <div className={cn("mt-1.5 rounded border px-3 py-2 text-xs leading-5", anyFailed ? "border-danger/40 bg-danger/5" : "border-line bg-editor")}>
              <p className="font-semibold text-muted">Summary</p>
              <p className="mt-1 whitespace-pre-wrap">{summary}</p>
            </div>
          )}
          <div className="mt-2 space-y-1">
            {results.map((r, i) => (
              <div key={`${r.agentId}-${i}`} className="rounded border border-line text-xs">
                <button
                  type="button"
                  className="flex w-full items-center justify-between px-2 py-1.5 hover:bg-hover"
                  onClick={() => setExpandedAgent(expandedAgent === `${r.agentId}-${i}` ? null : `${r.agentId}-${i}`)}
                >
                  <div className="flex items-center gap-2">
                    <StatusBadge status={r.status} />
                    <span className="font-mono">{r.agentId}</span>
                    {r.filesChanged.length > 0 && <span className="text-faint">{r.filesChanged.length} file(s)</span>}
                  </div>
                  <div className="flex items-center gap-2 text-faint">
                    <span>{(r.runtimeMs / 1000).toFixed(1)}s</span>
                    <span>{expandedAgent === `${r.agentId}-${i}` ? "▲" : "▼"}</span>
                  </div>
                </button>
                {expandedAgent === `${r.agentId}-${i}` && (
                  <div className="border-t border-line px-2 py-2 space-y-1">
                    {r.summary && <p className="whitespace-pre-wrap text-muted">{r.summary}</p>}
                    {r.evidence && <p className="text-faint italic">{r.evidence}</p>}
                    {r.filesChanged.length > 0 && (
                      <ul className="font-mono text-[10px] text-faint">
                        {r.filesChanged.map((f) => <li key={f}>{f}</li>)}
                      </ul>
                    )}
                    {r.error && (
                      <div className="space-y-1">
                        <p className="text-danger">{r.error}</p>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className="rounded border border-line px-1.5 py-0.5 text-[10px] hover:bg-hover"
                            onClick={() => void retrySubagent(r.agentId)}
                          >
                            Retry subagent
                          </button>
                          <button
                            type="button"
                            className="rounded border border-line px-1.5 py-0.5 text-[10px] hover:bg-hover"
                            onClick={() => navigator.clipboard.writeText(r.error ?? "").catch(() => undefined)}
                          >
                            Copy error
                          </button>
                        </div>
                      </div>
                    )}
                    <p className="text-[10px] text-faint">
                      {r.promptTokens + r.completionTokens} tokens ({r.promptTokens}↑ {r.completionTokens}↓)
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {error && <p className="mt-3 text-xs text-danger">{error}</p>}
    </div>
  );
}
