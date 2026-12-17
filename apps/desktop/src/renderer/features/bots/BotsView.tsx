import { useEffect, useRef, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { useWorkspaceStore } from "../../store/workspace-store";
import { useBots, loadBots } from "../../store/bot-store";
import { cn } from "../../lib/format";

// ── Types ─────────────────────────────────────────────────────────────────────

interface BotFallbackChain { primary: string; fallbacks: string[]; }
interface BotApprovalPolicy {
  autonomy: "ask" | "agent" | "plan-only";
  maxSteps: number; maxCostUsd: number; maxTimeSeconds: number;
  requireApprovalForWrites: boolean;
}
export interface BotDefinition {
  id: string; name: string; icon: string; description: string; role: string;
  systemPrompt: string; modelChain: BotFallbackChain; temperature: number;
  contextSize: number; allowedTools: string[]; mcpServers: string[];
  rules: string[]; skills: string[]; knowledgePaths: string[];
  memoryEnabled: boolean; approvalPolicy: BotApprovalPolicy;
  builtin: boolean; scope: string; tags: string[];
}

interface TestResult {
  answer: string; promptTokens: number; completionTokens: number;
  costUsd: number; toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  modelId: string;
}

const TOOLS = ["read_file", "search_files", "edit_file", "create_file", "delete_file", "repo_map", "run_command", "run_tests"];
const AUTONOMY_OPTIONS = ["ask", "agent", "plan-only"] as const;

function makeId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return slug || "bot-" + Date.now().toString(36);
}

function emptyBot(): BotDefinition {
  return {
    id: "", name: "", icon: "🤖", description: "", role: "assistant",
    systemPrompt: "", modelChain: { primary: "", fallbacks: [] },
    temperature: 0.2, contextSize: 0, allowedTools: ["read_file", "search_files", "repo_map"],
    mcpServers: [], rules: [], skills: [], knowledgePaths: [],
    memoryEnabled: true,
    approvalPolicy: { autonomy: "ask", maxSteps: 20, maxCostUsd: 1.0, maxTimeSeconds: 300, requireApprovalForWrites: true },
    builtin: false, scope: "global", tags: [],
  };
}

// ── Toast ─────────────────────────────────────────────────────────────────────

function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2500);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md border border-line bg-editor px-4 py-2 text-xs shadow-lg">
      {message}
    </div>
  );
}

// ── Bot editor form ───────────────────────────────────────────────────────────

function BotEditor({ bot, onSave, onCancel, saving }: {
  bot: BotDefinition; onSave: (b: BotDefinition) => void; onCancel: () => void; saving: boolean;
}) {
  const [form, setForm] = useState<BotDefinition>({ ...bot });
  const [nameError, setNameError] = useState("");
  const [testPrompt, setTestPrompt] = useState("What can you do?");
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const session = useWorkspaceStore((s) => s.session);

  function set<K extends keyof BotDefinition>(key: K, value: BotDefinition[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    if (key === "name") setNameError("");
  }

  function setPolicy<K extends keyof BotApprovalPolicy>(key: K, value: BotApprovalPolicy[K]) {
    setForm((f) => ({ ...f, approvalPolicy: { ...f.approvalPolicy, [key]: value } }));
  }

  function toggleTool(tool: string) {
    setForm((f) => ({
      ...f,
      allowedTools: f.allowedTools.includes(tool)
        ? f.allowedTools.filter((t) => t !== tool)
        : [...f.allowedTools, tool],
    }));
  }

  async function runTest() {
    setTesting(true); setTestResult(null);
    try {
      const r = await getDesktop().backendRequest({
        method: "POST",
        path: `/api/v1/bots/${form.id || "preview"}/test`,
        body: { prompt: testPrompt, root: session?.rootPath ?? "" },
      });
      if (r.ok) setTestResult(r.body as TestResult);
    } catch { /* ignore */ } finally { setTesting(false); }
  }

  function handleSave() {
    if (!form.name.trim()) { setNameError("Name is required"); return; }
    const id = form.id || makeId(form.name);
    onSave({ ...form, id });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3 text-xs gap-3">
      <div className="flex gap-2">
        <div className="flex flex-col gap-1 w-12">
          <label className="text-faint">Icon</label>
          <input className="h-8 w-12 rounded border border-line bg-canvas text-center text-lg"
            value={form.icon} onChange={(e) => set("icon", e.target.value)} maxLength={2} />
        </div>
        <div className="flex flex-1 flex-col gap-1">
          <label className="text-faint">Name <span className="text-danger">*</span></label>
          <input className={cn("h-8 rounded border bg-canvas px-2", nameError ? "border-danger" : "border-line")}
            value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="My Bot" />
          {nameError && <p className="text-[10px] text-danger">{nameError}</p>}
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-faint">ID (slug)</label>
        <input className="h-8 rounded border border-line bg-canvas px-2 font-mono"
          value={form.id} onChange={(e) => set("id", e.target.value)}
          placeholder={form.name ? makeId(form.name) : "my-bot"} />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-faint">Description</label>
        <input className="h-8 rounded border border-line bg-canvas px-2"
          value={form.description} onChange={(e) => set("description", e.target.value)} />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-col gap-1">
          <label className="text-faint">Role</label>
          <input className="h-8 rounded border border-line bg-canvas px-2"
            value={form.role} onChange={(e) => set("role", e.target.value)} placeholder="assistant" />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-faint">Scope</label>
          <select className="h-8 rounded border border-line bg-canvas px-2"
            value={form.scope} onChange={(e) => set("scope", e.target.value)}>
            <option value="global">Global</option>
            <option value="project" disabled={!session}>Project (.harbor/bots/)</option>
          </select>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-faint">System prompt <span className="text-muted">(supports {"{{project}}"}, {"{{selection}}"}, {"{{rules}}"})</span></label>
        <textarea className="min-h-[80px] rounded border border-line bg-canvas px-2 py-1 font-mono leading-5 resize-y"
          value={form.systemPrompt} onChange={(e) => set("systemPrompt", e.target.value)} rows={4} />
      </div>
      <div className="flex gap-2">
        <div className="flex flex-1 flex-col gap-1">
          <label className="text-faint">Primary model</label>
          <input className="h-8 rounded border border-line bg-canvas px-2 font-mono"
            value={form.modelChain.primary}
            onChange={(e) => set("modelChain", { ...form.modelChain, primary: e.target.value })}
            placeholder="(local default)" />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-faint">Temperature</label>
          <input type="number" min={0} max={2} step={0.05}
            className="h-8 w-20 rounded border border-line bg-canvas px-2"
            value={form.temperature} onChange={(e) => set("temperature", Number(e.target.value))} />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-faint">Allowed tools</label>
        <div className="flex flex-wrap gap-1">
          {TOOLS.map((t) => (
            <button key={t} type="button"
              className={cn("rounded px-1.5 py-0.5 text-[10px] border", form.allowedTools.includes(t) ? "border-accent bg-accent/15 text-accent" : "border-line text-faint")}
              onClick={() => toggleTool(t)}>{t}</button>
          ))}
        </div>
      </div>
      <div className="flex gap-4 items-center">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={form.memoryEnabled} onChange={(e) => set("memoryEnabled", e.target.checked)} />
          Memory
        </label>
        <div className="flex items-center gap-1.5">
          <span className="text-faint">Autonomy:</span>
          {AUTONOMY_OPTIONS.map((a) => (
            <button key={a} type="button"
              className={cn("rounded px-1.5 py-0.5 text-[10px] border", form.approvalPolicy.autonomy === a ? "border-accent bg-accent/15 text-accent" : "border-line text-faint")}
              onClick={() => setPolicy("autonomy", a)}>{a}</button>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        <div className="flex flex-col gap-1">
          <label className="text-faint">Max steps</label>
          <input type="number" min={1} max={200} className="h-8 w-16 rounded border border-line bg-canvas px-2"
            value={form.approvalPolicy.maxSteps} onChange={(e) => setPolicy("maxSteps", Number(e.target.value))} />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-faint">Max cost $</label>
          <input type="number" min={0} step={0.1} className="h-8 w-20 rounded border border-line bg-canvas px-2"
            value={form.approvalPolicy.maxCostUsd} onChange={(e) => setPolicy("maxCostUsd", Number(e.target.value))} />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-faint">Max time (s)</label>
          <input type="number" min={1} className="h-8 w-20 rounded border border-line bg-canvas px-2"
            value={form.approvalPolicy.maxTimeSeconds} onChange={(e) => setPolicy("maxTimeSeconds", Number(e.target.value))} />
        </div>
      </div>
      {/* Test panel */}
      <div className="rounded border border-line bg-canvas/50 p-2 flex flex-col gap-2">
        <span className="font-semibold text-muted">Test panel</span>
        <div className="flex gap-1">
          <input className="h-7 flex-1 rounded border border-line bg-editor px-2"
            value={testPrompt} onChange={(e) => setTestPrompt(e.target.value)}
            placeholder="Sample prompt…" />
          <button type="button"
            className="rounded border border-line px-2 py-0.5 hover:text-ink disabled:opacity-40"
            onClick={() => void runTest()} disabled={testing || !form.id}>
            {testing ? "…" : "Run"}
          </button>
        </div>
        {testResult && (
          <div className="text-[10px] space-y-0.5">
            <p className="text-faint">Model: {testResult.modelId} · {testResult.promptTokens}↑ {testResult.completionTokens}↓ · ~${testResult.costUsd.toFixed(5)}</p>
            {testResult.toolCalls.length > 0 && <p className="text-faint">Tools: {testResult.toolCalls.map((t) => t.name).join(", ")}</p>}
            <pre className="max-h-24 overflow-auto rounded bg-editor p-1 font-mono">{testResult.answer.slice(0, 400)}</pre>
          </div>
        )}
      </div>
      <div className="flex gap-2 pt-1">
        <button type="button"
          className="flex items-center gap-1.5 rounded bg-accent px-3 py-1 text-accent-ink disabled:opacity-50"
          onClick={handleSave} disabled={saving}>
          {saving ? <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-accent-ink border-t-transparent" /> : null}
          Save
        </button>
        <button type="button" className="rounded border border-line px-3 py-1 hover:text-ink" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// ── Bot list item ─────────────────────────────────────────────────────────────

function BotItem({ bot, active, onSelect, onEdit, onDuplicate, onDelete, onExport }: {
  bot: BotDefinition; active: boolean;
  onSelect: () => void; onEdit: () => void; onDuplicate: () => void;
  onDelete: () => void; onExport: () => void;
}) {
  return (
    <div className={cn("group flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs", active ? "bg-accent/10" : "hover:bg-hover")}
      onClick={onSelect}>
      <span className="text-base shrink-0">{bot.icon}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{bot.name}</p>
        <p className="truncate text-[10px] text-faint">{bot.description || bot.role}</p>
      </div>
      {bot.builtin && <span className="shrink-0 rounded bg-line px-1 text-[9px] text-faint">built-in</span>}
      {bot.scope === "project" && <span className="shrink-0 rounded bg-accent/10 px-1 text-[9px] text-accent">project</span>}
      <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
        <button type="button" title="Edit" className="text-faint hover:text-ink" onClick={(e) => { e.stopPropagation(); onEdit(); }}>✎</button>
        <button type="button" title="Duplicate" className="text-faint hover:text-ink" onClick={(e) => { e.stopPropagation(); onDuplicate(); }}>⧉</button>
        <button type="button" title="Export YAML" className="text-faint hover:text-ink" onClick={(e) => { e.stopPropagation(); onExport(); }}>↓</button>
        {!bot.builtin && (
          <button type="button" title="Delete" className="text-faint hover:text-danger" onClick={(e) => { e.stopPropagation(); onDelete(); }}>×</button>
        )}
      </div>
    </div>
  );
}

// ── Invalid bot item ──────────────────────────────────────────────────────────

function InvalidBotItem({ entry }: { entry: { source: string; error: string } }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="rounded border border-danger/30 bg-danger/5 px-2 py-1.5 text-xs">
      <div className="flex items-center gap-1">
        <span className="text-danger">⚠</span>
        <span className="flex-1 truncate font-mono text-[10px] text-faint">{entry.source}</span>
        <button type="button" className="text-[10px] text-danger hover:underline" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Hide" : "Show error"}
        </button>
      </div>
      {expanded && <pre className="mt-1 max-h-20 overflow-auto text-[10px] text-danger/80">{entry.error}</pre>}
    </div>
  );
}

// ── Main BotsView ─────────────────────────────────────────────────────────────

export function BotsView() {
  const session = useWorkspaceStore((s) => s.session);
  const { bots, errors } = useBots();
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<BotDefinition | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function showToast(msg: string) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(msg);
  }

  async function handleSave(bot: BotDefinition) {
    setSaving(true);
    setError(null);
    const body: Record<string, unknown> = { ...bot };
    if (session && bot.scope === "project") body.root = session.rootPath;
    try {
      const r = await getDesktop().backendRequest({ method: "PUT", path: `/api/v1/bots/${bot.id}`, body });
      if (!r.ok) {
        const errBody = r.body as { error?: { message?: string } };
        const msg = errBody?.error?.message ?? `Save failed (HTTP ${r.status})`;
        // Strip raw Pydantic JSON noise — show only the first line
        setError(msg.split("\n")[0]);
        return;
      }
      setEditing(null);
      setCreating(false);
      setSelected(bot.id);
      await loadBots(session?.rootPath);
      showToast(creating ? "Bot created" : "Bot saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(bot: BotDefinition) {
    if (!window.confirm(`Delete bot "${bot.name}"?`)) return;
    const r = await getDesktop().backendRequest({
      method: "DELETE",
      path: `/api/v1/bots/${bot.id}${session ? `?root=${encodeURIComponent(session.rootPath)}` : ""}`,
      body: {},
    }).catch(() => null);
    if (r && !r.ok) {
      const errBody = r.body as { error?: { message?: string } };
      setError(errBody?.error?.message ?? "Delete failed");
      return;
    }
    if (selected === bot.id) setSelected(null);
    await loadBots(session?.rootPath);
    showToast("Bot deleted");
  }

  async function handleDuplicate(bot: BotDefinition) {
    const newId = bot.id + "-copy";
    const newName = bot.name + " (copy)";
    const r = await getDesktop().backendRequest({
      method: "POST", path: `/api/v1/bots/${bot.id}/duplicate`,
      body: { newId, newName },
    }).catch(() => null);
    if (r && !r.ok) {
      const errBody = r.body as { error?: { message?: string } };
      setError(errBody?.error?.message ?? "Duplicate failed");
      return;
    }
    await loadBots(session?.rootPath);
    showToast("Bot duplicated");
  }

  async function handleExport(bot: BotDefinition) {
    const r = await getDesktop().backendRequest({ method: "GET", path: `/api/v1/bots/${bot.id}/export?fmt=yaml` });
    if (!r.ok) return;
    const blob = new Blob([typeof r.body === "string" ? r.body : JSON.stringify(r.body, null, 2)], { type: "application/yaml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `${bot.id}.yaml`; a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport() {
    const input = document.createElement("input");
    input.type = "file"; input.accept = ".json,.yaml,.yml"; input.multiple = true;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      for (const file of files) {
        const text = await file.text();
        let parsed: unknown;
        try {
          if (file.name.endsWith(".json")) {
            parsed = JSON.parse(text);
          } else {
            // Minimal YAML→JSON: send raw text and let backend parse
            parsed = text;
          }
        } catch { setError("Invalid file: " + file.name); continue; }
        const body = typeof parsed === "string" ? { bot: parsed } : { bot: parsed };
        const r = await getDesktop().backendRequest({ method: "POST", path: "/api/v1/bots/import", body }).catch(() => null);
        if (r && !r.ok) {
          const errBody = r.body as { error?: { message?: string } };
          setError(errBody?.error?.message ?? "Import failed");
        }
      }
      await loadBots(session?.rootPath);
      showToast("Import complete");
    };
    input.click();
  }

  async function handleRestoreStarters() {
    await loadBots(session?.rootPath);
    showToast("Starter bots restored");
  }

  // Group bots
  const builtins = bots.filter((b) => b.builtin);
  const globals = bots.filter((b) => !b.builtin && b.scope === "global");
  const projectBots = bots.filter((b) => !b.builtin && b.scope === "project");

  if (editing || creating) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            {creating ? "New Bot" : `Edit: ${editing?.name}`}
          </span>
        </div>
        {error && <p className="px-3 py-1 text-[10px] text-danger">{error}</p>}
        <BotEditor
          bot={editing ?? emptyBot()}
          onSave={handleSave}
          onCancel={() => { setEditing(null); setCreating(false); setError(null); }}
          saving={saving}
        />
        {toast && <Toast message={toast} onDone={() => setToast(null)} />}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="bots-view">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Bots</span>
        <div className="flex gap-1">
          <button type="button" title="Import bot" className="text-[10px] text-faint hover:text-ink" onClick={() => void handleImport()}>↑ Import</button>
          <button type="button" title="New bot" className="rounded border border-line px-1.5 py-0.5 text-[10px] hover:text-ink"
            onClick={() => { setCreating(true); setError(null); }}>+ New</button>
        </div>
      </div>
      {error && <p className="px-3 py-1 text-[10px] text-danger">{error}</p>}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-1 gap-0.5">
        {/* Invalid bots */}
        {errors.map((e, i) => <InvalidBotItem key={i} entry={e} />)}

        {/* Empty state — only when truly zero bots */}
        {bots.length === 0 && errors.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
            <p className="text-[11px] text-faint">No bots yet.</p>
            <button type="button" className="rounded bg-accent px-3 py-1 text-[11px] text-accent-ink"
              onClick={() => { setCreating(true); setError(null); }}>Create your first bot</button>
            <button type="button" className="text-[10px] text-faint hover:text-ink"
              onClick={() => void handleRestoreStarters()}>Restore starter bots</button>
          </div>
        )}

        {/* Built-in group */}
        {builtins.length > 0 && (
          <>
            <p className="px-1 pt-1 text-[9px] font-semibold uppercase tracking-widest text-faint">Built-in</p>
            {builtins.map((bot) => (
              <BotItem key={bot.id} bot={bot} active={selected === bot.id}
                onSelect={() => setSelected(bot.id === selected ? null : bot.id)}
                onEdit={() => { setEditing(bot); setError(null); }}
                onDuplicate={() => void handleDuplicate(bot)}
                onDelete={() => void handleDelete(bot)}
                onExport={() => void handleExport(bot)}
              />
            ))}
          </>
        )}

        {/* Global group */}
        {globals.length > 0 && (
          <>
            <p className="px-1 pt-1 text-[9px] font-semibold uppercase tracking-widest text-faint">Global</p>
            {globals.map((bot) => (
              <BotItem key={bot.id} bot={bot} active={selected === bot.id}
                onSelect={() => setSelected(bot.id === selected ? null : bot.id)}
                onEdit={() => { setEditing(bot); setError(null); }}
                onDuplicate={() => void handleDuplicate(bot)}
                onDelete={() => void handleDelete(bot)}
                onExport={() => void handleExport(bot)}
              />
            ))}
          </>
        )}

        {/* Project group */}
        {projectBots.length > 0 && (
          <>
            <p className="px-1 pt-1 text-[9px] font-semibold uppercase tracking-widest text-faint">Project</p>
            {projectBots.map((bot) => (
              <BotItem key={bot.id} bot={bot} active={selected === bot.id}
                onSelect={() => setSelected(bot.id === selected ? null : bot.id)}
                onEdit={() => { setEditing(bot); setError(null); }}
                onDuplicate={() => void handleDuplicate(bot)}
                onDelete={() => void handleDelete(bot)}
                onExport={() => void handleExport(bot)}
              />
            ))}
          </>
        )}
      </div>
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </div>
  );
}
