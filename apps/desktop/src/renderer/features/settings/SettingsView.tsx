import { useEffect, useMemo, useState } from "react";
import type { EditorSettings } from "@harbor/contracts";
import { getModelCatalog, refreshBackendInfo, type ModelCatalogView } from "../../api/client";
import { desktopAvailable, getDesktop } from "../../desktop/bridge";
import { useConnectionStore } from "../../store/connection-store";
import { useEditorSettings } from "../../store/editor-settings-store";
import { useUiStore, type ThemeName } from "../../store/ui-store";

export function SettingsView() {
  const theme = useUiStore((state) => state.setTheme);
  const current = useUiStore((state) => state.theme);
  const meta = useConnectionStore((state) => state.meta);
  const health = useConnectionStore((state) => state.health);
  const status = useConnectionStore((state) => state.status);
  const [serviceUrl, setServiceUrl] = useState("Loading…");
  const [catalog, setCatalog] = useState<ModelCatalogView | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const editor = useEditorSettings();
  const visible = (label: string) => label.toLowerCase().includes(filter.trim().toLowerCase());
  const chooseTheme = (name: ThemeName) => {
    theme(name);
    void editor.update({ theme: name });
  };

  useEffect(() => {
    if (!desktopAvailable()) {
      setServiceUrl("Desktop bridge unavailable");
      return;
    }
    void getDesktop().getRuntime().then((runtime) => setServiceUrl(runtime.backendUrl));
    if (status.state !== "connected") return;
    void refreshBackendInfo();
    void getModelCatalog()
      .then((next) => {
        setCatalog(next);
        setCatalogError(null);
      })
      .catch((error: unknown) => {
        setCatalog(null);
        setCatalogError(error instanceof Error ? error.message : "The model catalog could not be loaded.");
      });
  }, [status.state]);

  return (
    <div className="h-full overflow-auto bg-editor px-8 py-8">
      <p className="text-xs uppercase tracking-[0.16em] text-accent">Settings</p>
      <h2 className="mt-2 text-2xl font-semibold">This computer</h2>
      <input
        aria-label="Search settings"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder="Search settings"
        className="mt-4 h-8 w-full max-w-md rounded border border-line bg-canvas px-2 text-sm"
      />
      {visible("appearance theme") ? (
      <section id="appearance" className="mt-8">
        <h3 className="text-sm font-semibold">Appearance</h3>
        <div className="mt-3 flex gap-3">
          <ThemeCard name="dark" label="Dark" active={current === "dark"} onSelect={chooseTheme} />
          <ThemeCard name="light" label="Light" active={current === "light"} onSelect={chooseTheme} />
          <ThemeCard name="hc-dark" label="High contrast" active={current === "hc-dark"} onSelect={chooseTheme} />
          <ThemeCard name="hc-light" label="High contrast light" active={current === "hc-light"} onSelect={chooseTheme} />
        </div>
      </section>
      ) : null}
      {visible("editor font tab wrap minimap") ? (
      <section id="editor" className="mt-8 max-w-2xl text-sm">
        <h3 className="text-sm font-semibold">Editor</h3>
        <div className="mt-3 flex gap-4" data-testid="settings-scope">
          <label><input type="radio" name="settings-scope" checked={editor.scope === "user"} onChange={() => editor.setScope("user")} /> User settings.json</label>
          <label><input type="radio" name="settings-scope" checked={editor.scope === "workspace"} onChange={() => editor.setScope("workspace")} /> Workspace .harbor/settings.json</label>
        </div>
        <div className="mt-3 grid grid-cols-[12rem_1fr] items-center gap-2">
          <label htmlFor="setting-font-size">Font size</label>
          <input id="setting-font-size" data-testid="setting-font-size" type="number" className="h-8 rounded border border-line bg-canvas px-2" value={editor.fontSize} onChange={(event) => void editor.update({ fontSize: Number(event.target.value) })} />
          <label htmlFor="setting-font-family">Font family</label>
          <input id="setting-font-family" className="h-8 rounded border border-line bg-canvas px-2" value={editor.fontFamily} onChange={(event) => void editor.update({ fontFamily: event.target.value })} />
          <label htmlFor="setting-line-height">Line height</label>
          <input id="setting-line-height" type="number" className="h-8 rounded border border-line bg-canvas px-2" value={editor.lineHeight} onChange={(event) => void editor.update({ lineHeight: Number(event.target.value) })} />
          <label htmlFor="setting-tab-size">Tab size</label>
          <input id="setting-tab-size" type="number" className="h-8 rounded border border-line bg-canvas px-2" value={editor.tabSize} onChange={(event) => void editor.update({ tabSize: Number(event.target.value) })} />
        </div>
        <div className="mt-3 flex flex-col gap-2">
          <label><input type="checkbox" checked={editor.insertSpaces} onChange={(event) => void editor.update({ insertSpaces: event.target.checked })} /> Insert spaces</label>
          <label><input type="checkbox" checked={editor.wordWrap === "on"} onChange={(event) => void editor.update({ wordWrap: event.target.checked ? "on" : "off" })} /> Word wrap</label>
          <label><input type="checkbox" checked={editor.minimap} onChange={(event) => void editor.update({ minimap: event.target.checked })} /> Minimap</label>
          <label><input type="checkbox" checked={editor.lineNumbers === "on"} onChange={(event) => void editor.update({ lineNumbers: event.target.checked ? "on" : "off" })} /> Line numbers</label>
          <label><input type="checkbox" checked={editor.renderWhitespace === "all"} onChange={(event) => void editor.update({ renderWhitespace: event.target.checked ? "all" : "none" })} /> Render whitespace</label>
          <label><input type="checkbox" checked={editor.autoSave === "afterDelay"} onChange={(event) => void editor.update({ autoSave: event.target.checked ? "afterDelay" : "off" })} /> Auto save</label>
          <label><input type="checkbox" checked={editor.formatOnSave} onChange={(event) => void editor.update({ formatOnSave: event.target.checked })} /> Format on save</label>
          <label><input type="checkbox" checked={editor.bracketPairColorization} onChange={(event) => void editor.update({ bracketPairColorization: event.target.checked })} /> Bracket pair colorization</label>
          <label><input type="checkbox" checked={editor.stickyScroll} onChange={(event) => void editor.update({ stickyScroll: event.target.checked })} /> Sticky scroll</label>
          <label>
            Cursor
            <select className="ml-2 rounded border border-line bg-canvas px-2 py-1" value={editor.cursorStyle} onChange={(event) => void editor.update({ cursorStyle: event.target.value as EditorSettings["cursorStyle"] })}>
              <option value="line">Line</option>
              <option value="block">Block</option>
              <option value="underline">Underline</option>
            </select>
          </label>
        </div>
      </section>
      ) : null}
      {visible("keyboard shortcut") ? (
      <section id="shortcuts" className="mt-8 max-w-2xl text-sm" data-testid="shortcut-editor">
        <h3 className="text-sm font-semibold">Keyboard shortcuts</h3>
        <p className="mt-2 text-xs text-muted">Rebind a command. Use mod for Ctrl on Windows and Command on macOS.</p>
        {([
          ["file.save", "Save", "mod+s"],
          ["go.quickOpen", "Quick Open", "mod+p"],
          ["view.commandPalette", "Command Palette", "mod+shift+p"],
          ["edit.comment", "Toggle Comment", "mod+/"],
          ["view.splitRight", "Split Right", "mod+\\"],
        ] as const).map(([id, label, fallback]) => (
          <label key={id} className="mt-3 grid grid-cols-[12rem_1fr] items-center gap-2">
            {label}
            <input
              aria-label={`${label} shortcut`}
              className="h-8 rounded border border-line bg-canvas px-2"
              value={editor.keybindings[id] ?? fallback}
              onChange={(event) => void editor.update({ keybindings: { ...editor.keybindings, [id]: event.target.value } })}
            />
          </label>
        ))}
      </section>
      ) : null}
      <section id="service" className="mt-8 max-w-2xl">
        <h3 className="text-sm font-semibold">Local service</h3>
        <dl className="mt-3 grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
          <dt className="text-muted">Status</dt>
          <dd>{status.state}</dd>
          <dt className="text-muted">Address</dt>
          <dd className="truncate font-mono text-xs">{serviceUrl}</dd>
          <dt className="text-muted">Version</dt>
          <dd>{health?.version ?? "Unavailable"}</dd>
          <dt className="text-muted">Data directory</dt>
          <dd className="truncate font-mono text-xs">{meta?.dataDir ?? "Waiting for the service"}</dd>
          <dt className="text-muted">Database</dt>
          <dd>{health?.database ?? "—"}</dd>
        </dl>
      </section>
      <section id="models" className="mt-8 max-w-2xl">
        <h3 className="text-sm font-semibold">Models on this computer</h3>
        {catalogError ? <p className="mt-2 text-sm text-warning">{catalogError}</p> : null}
        {catalog ? <ModelProfile catalog={catalog} /> : null}
        {!catalog && !catalogError ? (
          <p className="mt-2 text-sm text-muted">The model profile loads when the local service is connected.</p>
        ) : null}
      </section>
      {visible("context window tokens ollama num_ctx") ? (
      <section id="context" className="mt-8 max-w-2xl">
        <h3 className="text-sm font-semibold">Context window</h3>
        <p className="mt-2 text-sm leading-6 text-muted">
          Harbor auto-detects each model’s maximum context from Ollama and picks a VRAM-safe default
          (model weights + KV cache ≤ 8 GB). Override per model below.
        </p>
        <ContextSettings />
        <div className="mt-4 rounded border border-line bg-canvas p-3 text-xs leading-6">
          <p className="font-semibold">Ollama server tips (Windows PowerShell)</p>
          <p className="mt-1 text-muted">Set these environment variables before starting Ollama to unlock larger contexts and faster KV cache:</p>
          <CopyableCmd cmd="[System.Environment]::SetEnvironmentVariable('OLLAMA_CONTEXT_LENGTH','32768','User')" />
          <CopyableCmd cmd="[System.Environment]::SetEnvironmentVariable('OLLAMA_FLASH_ATTENTION','1','User')" />
          <CopyableCmd cmd="[System.Environment]::SetEnvironmentVariable('OLLAMA_KV_CACHE_TYPE','q8_0','User')" />
          <p className="mt-1 text-muted">Then restart Ollama. <code className="font-mono">OLLAMA_FLASH_ATTENTION=1</code> reduces VRAM usage. <code className="font-mono">OLLAMA_KV_CACHE_TYPE=q8_0</code> halves KV cache memory at minimal quality cost.</p>
        </div>
      </section>
      ) : null}
      <section className="mt-8 max-w-2xl">
        <h3 className="text-sm font-semibold">Offline</h3>
        <p className="mt-2 text-sm leading-6 text-muted">
          Harbor does not call a cloud model. A download runs only for a file URL published in the catalog, and it is
          labeled as a network step. Pause, resume, and checksum status appear here when a download exists.
        </p>
        <LocalOnlyToggle />
        <RuntimeAndDownloads />
      </section>
    </div>
  );
}

function LocalOnlyToggle() {
  const [localOnly, setLocalOnly] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void getDesktop().backendRequest({ method: "GET", path: "/api/v1/safety" })
      .then((r) => {
        const body = r.body as { localOnly?: boolean };
        setLocalOnly(body.localOnly ?? false);
      }).catch(() => undefined);
  }, []);

  async function toggle(): Promise<void> {
    setSaving(true);
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/safety/local-only",
        body: { enabled: !localOnly },
      });
      setLocalOnly((v) => !v);
    } catch { /* ignore */ } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 flex items-center gap-3">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={localOnly}
          onChange={() => void toggle()}
          disabled={saving}
        />
        <span className="font-medium">Local only mode</span>
      </label>
      <span className="text-xs text-muted">Blocks all cloud and network calls. Restart required to take effect.</span>
    </div>
  );
}

function RuntimeAndDownloads() {
  const [runtime, setRuntime] = useState<string>("Loading the local engine status…");
  const [downloads, setDownloads] = useState<Array<{ id: string; state: string; message: string; modelId: string }>>([]);

  useEffect(() => {
    if (!desktopAvailable()) return;
    const desktop = getDesktop();
    void desktop.backendRequest({ method: "GET", path: "/api/v1/models/runtime" }).then((result) => {
      const body = result.body as { modelId?: string | null; message?: string };
      setRuntime(body.modelId ? `Loaded ${body.modelId}. ${body.message ?? ""}` : (body.message ?? "No model is loaded."));
    });
    void desktop.backendRequest({ method: "GET", path: "/api/v1/models/downloads" }).then((result) => {
      const body = result.body as { downloads?: Array<{ id: string; state: string; message: string; modelId: string }> };
      setDownloads(body.downloads ?? []);
    });
  }, []);

  return (
    <div className="mt-4 space-y-2 text-sm" data-testid="model-runtime">
      <p>{runtime}</p>
      {downloads.length === 0 ? (
        <p className="text-muted">No download is in progress. The curated catalog has not published a weight file.</p>
      ) : (
        downloads.map((job) => (
          <p key={job.id}>
            {job.modelId}: {job.state}. {job.message}
          </p>
        ))
      )}
    </div>
  );
}

function ModelProfile({ catalog }: { catalog: ModelCatalogView }) {
  const coding = catalog.activeDefaults["senior-developer"];
  const vision = catalog.activeDefaults.vision;
  const embedding = catalog.activeDefaults.embedding;
  const budgetGb = catalog.memory ? (catalog.memory.memoryBudgetBytes / 1024 ** 3).toFixed(0) : null;
  return (
    <div className="mt-3 space-y-3 text-sm leading-6">
      <p>
        Profile <span className="font-medium">{catalog.activeProfile}</span>
        {budgetGb ? ` · ${budgetGb} GB budget` : ""}. One large model is loaded at a time. The coder is unloaded
        before a reasoning or embedding model is loaded.
      </p>
      <p>
        Coding agents start on{" "}
        <span className="font-medium">{coding?.modelId ?? "the low-tier coder"}</span>
        {coding?.quantization ? ` (${coding.quantization})` : ""}.
      </p>
      {vision?.message ? (
        <p role="status" className="text-warning">
          {vision.message}
        </p>
      ) : null}
      {embedding?.message ? <p className="text-muted">{embedding.message}</p> : null}
      <ModelFilter models={catalog.models ?? []} />
    </div>
  );
}

function ModelFilter({ models }: { models: Array<{ id: string; displayName: string; categories: string[] }> }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const categories = ["all", "coding", "reasoning", "lightweight", "embedding", "vision"];
  const visible = useMemo(
    () =>
      models.filter((model) => {
        const matchesCategory = category === "all" || model.categories.includes(category);
        const haystack = `${model.displayName} ${model.id}`.toLowerCase();
        return matchesCategory && haystack.includes(query.trim().toLowerCase());
      }),
    [models, category, query],
  );
  if (models.length === 0) return null;
  return (
    <div className="mt-4">
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Filter models"
        className="h-8 w-full rounded border border-line bg-editor px-2 text-sm"
      />
      <div className="mt-2 flex flex-wrap gap-1">
        {categories.map((item) => (
          <button key={item} type="button" className="rounded border border-line px-2 py-1 text-xs" onClick={() => setCategory(item)}>
            {item}
          </button>
        ))}
      </div>
      <ul className="mt-2 text-xs text-muted">
        {visible.map((model) => (
          <li key={model.id}>{model.displayName}</li>
        ))}
      </ul>
    </div>
  );
}

function ThemeCard({
  name,
  label,
  active,
  onSelect,
}: {
  name: ThemeName;
  label: string;
  active: boolean;
  onSelect: (theme: ThemeName) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className="w-36 rounded-lg border px-3 py-3 text-left text-sm"
      style={{ borderColor: active ? "var(--hb-accent)" : "var(--hb-border)" }}
      onClick={() => onSelect(name)}
    >
      <span className="block font-medium">{label}</span>
      <span className="text-xs text-muted">{active ? "In use" : "Switch"}</span>
    </button>
  );
}

const CTX_PRESETS = [4096, 8192, 16384, 32768, 65536, 131072];

function ContextSettings() {
  const [rows, setRows] = useState<Array<{ modelId: string; numCtx: number }>>([]);
  const [tag, setTag] = useState("");
  const [numCtx, setNumCtx] = useState(32768);
  const [info, setInfo] = useState<{ maxCtx?: number; safeDefault?: number; vramLimitCtx?: number; warnVram?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void getDesktop().backendRequest({ method: "GET", path: "/api/v1/chat/context-settings" })
      .then((r) => {
        const body = r.body as { settings?: Array<{ modelId: string; numCtx: number }> };
        setRows(body.settings ?? []);
      }).catch(() => undefined);
  }, [saving]);

  function lookupInfo(): void {
    if (!tag) return;
    void getDesktop().backendRequest({ method: "GET", path: `/api/v1/models/context?tag=${encodeURIComponent(tag)}&num_ctx=${numCtx}` })
      .then((r) => {
        setInfo(r.body as typeof info);
      }).catch(() => undefined);
  }

  async function save(): Promise<void> {
    if (!tag) return;
    setSaving(true);
    try {
      await getDesktop().backendRequest({
        method: "PUT",
        path: `/api/v1/chat/context-settings/${encodeURIComponent(tag)}`,
        body: { numCtx },
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 space-y-3 text-sm">
      <div className="flex flex-wrap gap-2 items-end">
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted">Ollama tag</label>
          <input
            className="h-8 rounded border border-line bg-canvas px-2 text-sm"
            placeholder="e.g. qwen2.5-coder:7b"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            onBlur={lookupInfo}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted">Context length</label>
          <select
            className="h-8 rounded border border-line bg-canvas px-2 text-sm"
            value={numCtx}
            onChange={(e) => { setNumCtx(Number(e.target.value)); lookupInfo(); }}
          >
            {CTX_PRESETS.map((p) => (
              <option key={p} value={p}>{(p / 1024).toFixed(0)}K</option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="h-8 rounded bg-accent px-3 text-sm text-accent-ink disabled:opacity-50"
          disabled={!tag || saving}
          onClick={() => void save()}
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {info && (
        <div className={`rounded border p-2 text-xs ${info.warnVram ? "border-warning/50 bg-warning/10 text-warning" : "border-line text-muted"}` }>
          {info.maxCtx ? <span>Model max: {info.maxCtx.toLocaleString()} • </span> : null}
          {info.safeDefault ? <span>VRAM-safe default: {info.safeDefault.toLocaleString()} • </span> : null}
          {info.vramLimitCtx ? <span>VRAM limit: {info.vramLimitCtx.toLocaleString()}</span> : null}
          {info.warnVram ? <p className="mt-1 font-medium">⚠ This context size may spill to CPU RAM or run out of memory on 8 GB VRAM.</p> : null}
        </div>
      )}
      {rows.length > 0 && (
        <table className="w-full text-xs">
          <thead><tr className="text-left text-faint"><th className="pb-1">Model</th><th className="pb-1">num_ctx</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.modelId}>
                <td className="font-mono pr-4">{r.modelId}</td>
                <td>{r.numCtx.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function CopyableCmd({ cmd }: { cmd: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-1 flex items-center gap-2">
      <code className="flex-1 rounded bg-editor px-2 py-0.5 font-mono text-[10px] break-all">{cmd}</code>
      <button
        type="button"
        className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] hover:text-ink"
        onClick={() => { void navigator.clipboard.writeText(cmd); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
      >
        {copied ? "✓" : "Copy"}
      </button>
    </div>
  );
}