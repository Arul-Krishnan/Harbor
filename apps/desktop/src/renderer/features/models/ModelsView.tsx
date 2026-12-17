import { useEffect, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { CLOUD_MODELS, CLOUD_PROVIDERS } from "../../../shared/cloud-catalog";

interface CatalogModel {
  id: string;
  displayName: string;
  family?: string;
  categories?: string[];
  hardwareTiers?: string[];
  parameterCount?: number;
  activeParameterCount?: number;
  ollamaTag?: string;
  license?: { spdx?: string; osi?: boolean };
  quantizations?: Array<{ name: string; estimatedRamBytes?: number }>;
  whySelected?: string;
}

interface InstalledModel {
  id: string;
  name?: string;
  size?: number;
}

type Role = "coder" | "planner" | "router" | "embeddings" | "autocomplete";

const ROLE_LABELS: Record<Role, string> = {
  coder: "Coder",
  planner: "Planner / Reviewer",
  router: "Router",
  embeddings: "Embeddings",
  autocomplete: "Autocomplete",
};

const DEFAULT_ROLES: Record<Role, string> = {
  coder: "qwen2.5-coder:7b",
  planner: "qwen3:4b",
  router: "qwen3:0.6b",
  embeddings: "nomic-embed-text",
  autocomplete: "qwen2.5-coder:1.5b",
};

const ROLE_STORAGE_KEY = "harbor-model-roles";

function loadRoles(): Record<Role, string> {
  try {
    const raw = localStorage.getItem(ROLE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ROLES };
    return { ...DEFAULT_ROLES, ...(JSON.parse(raw) as Partial<Record<Role, string>>) };
  } catch {
    return { ...DEFAULT_ROLES };
  }
}

function saveRoles(roles: Record<Role, string>): void {
  localStorage.setItem(ROLE_STORAGE_KEY, JSON.stringify(roles));
}

function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(0)} MB`;
  return `${bytes} B`;
}

function RecommendedBadge() {
  return (
    <span className="rounded bg-accent/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
      Recommended
    </span>
  );
}

function ModelCard({
  model,
  installed,
  machineRam,
  onPull,
  onDelete,
  progress,
}: {
  model: CatalogModel;
  installed: boolean;
  machineRam: number;
  onPull: (tag: string) => void;
  onDelete: (tag: string) => void;
  progress: string | null;
}) {
  const ramNeeded = model.quantizations?.[0]?.estimatedRamBytes ?? 0;
  const fits = machineRam === 0 || ramNeeded === 0 || ramNeeded <= machineRam;
  const tag = model.ollamaTag ?? model.id;
  const isLow = model.hardwareTiers?.includes("low");

  return (
    <div className="rounded-md border border-line bg-editor p-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">{model.displayName}</span>
            {isLow && fits && <RecommendedBadge />}
            {installed && (
              <span className="rounded bg-green-500/20 px-1.5 py-0.5 text-[10px] text-green-400">
                Installed
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-muted">
            {model.license?.spdx && <span>{model.license.spdx}</span>}
            {ramNeeded > 0 && <span>{formatBytes(ramNeeded)} RAM</span>}
            {model.categories?.map((c) => (
              <span key={c} className="capitalize">{c}</span>
            ))}
          </div>
          {model.whySelected && (
            <p className="mt-1 text-[11px] text-faint line-clamp-2">{model.whySelected}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          {!installed ? (
            <button
              type="button"
              className="rounded border border-line px-2 py-0.5 text-[11px] hover:border-accent hover:text-accent disabled:opacity-40"
              onClick={() => onPull(tag)}
              disabled={!!progress}
            >
              {progress ?? "Download"}
            </button>
          ) : (
            <button
              type="button"
              className="rounded border border-line px-2 py-0.5 text-[11px] text-danger hover:border-danger"
              onClick={() => onDelete(tag)}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ModelsView() {
  const [catalog, setCatalog] = useState<CatalogModel[]>([]);
  const [installed, setInstalled] = useState<InstalledModel[]>([]);
  const [machineRam, setMachineRam] = useState(0);
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [roles, setRoles] = useState<Record<Role, string>>(loadRoles);
  const [cloudProvider, setCloudProvider] = useState("groq");
  const [cloudKey, setCloudKey] = useState("");
  const [cloudNote, setCloudNote] = useState("");
  const [cloudNotice, setCloudNotice] = useState(false);
  const [filter, setFilter] = useState("");
  const [runtime, setRuntime] = useState<{ engine: string | null; modelId: string | null; memory: { ramBytes?: number; vramBytes?: number } | null } | null>(null);

  useEffect(() => {
    void getDesktop()
      .backendRequest({ method: "GET", path: "/api/v1/catalog/models" })
      .then((r) => {
        const body = r.body as { models?: CatalogModel[] };
        setCatalog(body.models ?? []);
      })
      .catch(() => undefined);

    void getDesktop()
      .backendRequest({ method: "GET", path: "/api/v1/models/ollama" })
      .then((r) => {
        const body = r.body as { models?: InstalledModel[] };
        setInstalled(body.models ?? []);
      })
      .catch(() => undefined);

    void getDesktop()
      .machineProfile()
      .then((p) => setMachineRam(p.ramBytes))
      .catch(() => undefined);

    void getDesktop()
      .backendRequest({ method: "GET", path: "/api/v1/models/runtime" })
      .then((r) => {
        const body = r.body as { engine?: string | null; modelId?: string | null; memory?: { ramBytes?: number; vramBytes?: number } | null };
        setRuntime({ engine: body.engine ?? null, modelId: body.modelId ?? null, memory: body.memory ?? null });
      })
      .catch(() => undefined);
  }, []);

  function setRole(role: Role, modelId: string): void {
    const next = { ...roles, [role]: modelId };
    setRoles(next);
    saveRoles(next);
  }

  async function pull(tag: string): Promise<void> {
    setProgress((p) => ({ ...p, [tag]: "Starting…" }));
    try {
      const r = await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/models/ollama/pull",
        body: { tag },
      });
      const body = r.body as { message?: string };
      setProgress((p) => ({ ...p, [tag]: body.message ?? "Queued" }));
      // Poll for completion
      const poll = setInterval(() => {
        void getDesktop()
          .backendRequest({ method: "GET", path: "/api/v1/models/ollama" })
          .then((res) => {
            const b = res.body as { models?: InstalledModel[] };
            const models = b.models ?? [];
            setInstalled(models);
            if (models.some((m) => m.name === tag || m.id === tag)) {
              clearInterval(poll);
              setProgress((p) => {
                const next = { ...p };
                delete next[tag];
                return next;
              });
            }
          })
          .catch(() => undefined);
      }, 3000);
      setTimeout(() => clearInterval(poll), 5 * 60 * 1000);
    } catch (err) {
      setProgress((p) => ({ ...p, [tag]: err instanceof Error ? err.message : "Failed" }));
    }
  }

  async function deleteModel(tag: string): Promise<void> {
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/models/ollama/delete",
        body: { tag },
      });
      setInstalled((prev) => prev.filter((m) => m.name !== tag && m.id !== tag));
    } catch (err) {
      setProgress((p) => ({ ...p, [tag]: err instanceof Error ? err.message : "Delete failed" }));
    }
  }

  async function testCloud(): Promise<void> {
    if (!cloudNotice) {
      setCloudNote("Tick the notice first.");
      return;
    }
    await getDesktop().writeWizard({ cloudNoticeAccepted: true });
    await getDesktop().saveCloudKey(cloudProvider, cloudKey);
    setCloudKey("");
    const model = CLOUD_MODELS.find((m) => m.provider === cloudProvider);
    if (!model) return;
    try {
      const result = await getDesktop().completeCloud(model.id, "Reply with the single word ok.");
      setCloudNote(result.text || "The provider answered.");
    } catch (err) {
      setCloudNote(err instanceof Error ? err.message : "Test failed.");
    }
  }

  const installedIds = new Set(installed.map((m) => m.name ?? m.id));
  const filtered = catalog.filter(
    (m) =>
      !filter ||
      m.displayName.toLowerCase().includes(filter.toLowerCase()) ||
      m.id.toLowerCase().includes(filter.toLowerCase()) ||
      m.categories?.some((c) => c.includes(filter.toLowerCase())),
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-3 py-3 text-sm" data-testid="models-view">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Models</h2>

      {/* Search */}
      <input
        aria-label="Filter models"
        className="mt-2 h-7 w-full rounded border border-line bg-editor px-2 text-xs"
        placeholder="Filter models…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />

      {/* Role assignment */}
      <section className="mt-4">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Role assignment</h3>
        <div className="mt-2 grid gap-1.5">
          {(Object.keys(ROLE_LABELS) as Role[]).map((role) => (
            <label key={role} className="flex items-center gap-2 text-xs">
              <span className="w-36 shrink-0 text-muted">{ROLE_LABELS[role]}</span>
              <input
                aria-label={`${ROLE_LABELS[role]} model`}
                className="h-6 min-w-0 flex-1 rounded border border-line bg-editor px-2 text-[11px]"
                value={roles[role]}
                onChange={(e) => setRole(role, e.target.value)}
              />
            </label>
          ))}
        </div>
      </section>

      {/* GPU / VRAM dashboard */}
      <section className="mt-4 rounded-md border border-line bg-editor p-3 text-xs">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Runtime</h3>
        {runtime ? (
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
            <dt className="text-faint">Engine</dt>
            <dd>{runtime.engine ?? "none"}</dd>
            <dt className="text-faint">Loaded model</dt>
            <dd className="truncate">{runtime.modelId ?? "—"}</dd>
            {runtime.memory?.ramBytes != null && (
              <>
                <dt className="text-faint">RAM used</dt>
                <dd>{formatBytes(runtime.memory.ramBytes)}</dd>
              </>
            )}
            {runtime.memory?.vramBytes != null && (
              <>
                <dt className="text-faint">VRAM used</dt>
                <dd>{formatBytes(runtime.memory.vramBytes)}</dd>
              </>
            )}
            {!runtime.memory && (
              <>
                <dt className="text-faint">Memory</dt>
                <dd className="text-faint">No live data — catalog sizes are estimates.</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="mt-1 text-faint">Connecting…</p>
        )}
        {machineRam > 0 && (
          <p className="mt-2 text-faint">System RAM: {formatBytes(machineRam)}</p>
        )}
      </section>

      {/* Catalog */}
      <section className="mt-4">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
          Catalog ({filtered.length})
        </h3>
        <div className="mt-2 flex flex-col gap-2">
          {filtered.map((model) => (
            <ModelCard
              key={model.id}
              model={model}
              installed={installedIds.has(model.ollamaTag ?? model.id)}
              machineRam={machineRam}
              onPull={pull}
              onDelete={deleteModel}
              progress={progress[model.ollamaTag ?? model.id] ?? null}
            />
          ))}
        </div>
      </section>

      {/* Cloud section */}
      <section className="mt-6 border-t border-line pt-4" data-testid="cloud-section">
        <h3 className="font-semibold">Cloud models (optional)</h3>
        <p className="mt-1 text-xs text-muted">
          Off by default. Only free Apache-2.0 open-weight models. Never used as a fallback.
        </p>
        <label className="mt-2 block text-xs">
          Provider
          <select
            aria-label="Cloud provider"
            className="ml-2 rounded border border-line bg-canvas px-2 py-0.5 text-xs"
            value={cloudProvider}
            onChange={(e) => setCloudProvider(e.target.value)}
          >
            {CLOUD_PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
        <p className="mt-1 text-[11px] text-muted">
          {CLOUD_PROVIDERS.find((p) => p.id === cloudProvider)?.freeNote}
        </p>
        <ul className="mt-1 text-[11px]">
          {CLOUD_MODELS.filter((m) => m.provider === cloudProvider).map((m) => (
            <li key={m.id}>
              <span className="rounded bg-accent/15 px-1 text-[10px] uppercase">Cloud</span>{" "}
              {m.displayName} · {m.license}
            </li>
          ))}
        </ul>
        <label className="mt-2 block text-xs">
          <input
            type="checkbox"
            checked={cloudNotice}
            onChange={(e) => setCloudNotice(e.target.checked)}
          />{" "}
          Sending a prompt to a cloud model uploads that prompt to the provider.
        </label>
        <label className="mt-2 block text-xs">
          API key
          <input
            aria-label="Cloud API key"
            type="password"
            className="ml-2 h-7 w-56 rounded border border-line bg-canvas px-2 text-xs"
            value={cloudKey}
            onChange={(e) => setCloudKey(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="mt-2 rounded border border-line px-2 py-0.5 text-xs"
          onClick={() => void testCloud()}
        >
          Test and save key
        </button>
        {cloudNote && <p className="mt-1 text-[11px]">{cloudNote}</p>}
      </section>
    </div>
  );
}
