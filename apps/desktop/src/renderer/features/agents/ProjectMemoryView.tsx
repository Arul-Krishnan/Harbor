import { useEffect, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { useWorkspaceStore } from "../../store/workspace-store";
import { cn } from "../../lib/format";

interface MemoryFact {
  id: string;
  fact: string;
  createdAt?: string;
}

export function ProjectMemoryView() {
  const session = useWorkspaceStore((state) => state.session);
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [loading, setLoading] = useState(false);
  const [newFact, setNewFact] = useState("");
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load(): Promise<void> {
    if (!session) return;
    setLoading(true);
    try {
      const result = await getDesktop().backendRequest({
        method: "GET",
        path: `/api/v1/agent/memory?root=${encodeURIComponent(session.rootPath)}`,
      });
      const body = result.body as { facts?: MemoryFact[] };
      setFacts(body.facts ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load memory");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.rootPath]);

  async function addFact(): Promise<void> {
    if (!session || !newFact.trim()) return;
    try {
      await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/agent/memory",
        body: { root: session.rootPath, fact: newFact.trim() },
      });
      setNewFact("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add");
    }
  }

  async function deleteFact(id: string): Promise<void> {
    try {
      await getDesktop().backendRequest({
        method: "DELETE",
        path: `/api/v1/agent/memory/${id}`,
      });
      setFacts((prev) => prev.filter((f) => f.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete");
    }
  }

  async function saveEdit(id: string): Promise<void> {
    if (!session || !editText.trim()) return;
    try {
      // Delete old + add new (no update endpoint needed)
      await getDesktop().backendRequest({ method: "DELETE", path: `/api/v1/agent/memory/${id}` });
      await getDesktop().backendRequest({
        method: "POST",
        path: "/api/v1/agent/memory",
        body: { root: session.rootPath, fact: editText.trim() },
      });
      setEditingId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    }
  }

  const filtered = facts.filter(
    (f) => !search || f.fact.toLowerCase().includes(search.toLowerCase()),
  );

  if (!session) {
    return <p className="px-3 py-4 text-sm text-muted">Open a folder to view project memory.</p>;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 py-3 text-sm" data-testid="project-memory-view">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Project Memory</h2>
      <p className="mt-1 text-[10px] text-faint truncate" title={session.rootPath}>{session.rootPath}</p>

      {error && (
        <p className="mt-1 text-[10px] text-danger">{error}</p>
      )}

      <input
        aria-label="Search memory"
        className="mt-2 h-6 w-full rounded border border-line bg-canvas px-2 text-[11px]"
        placeholder="Search facts…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      <div className="mt-2 flex gap-1">
        <input
          aria-label="New memory fact"
          className="h-6 min-w-0 flex-1 rounded border border-line bg-canvas px-2 text-[11px]"
          placeholder="Add a fact…"
          value={newFact}
          onChange={(e) => setNewFact(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void addFact(); }}
        />
        <button
          type="button"
          className="rounded bg-accent px-2 py-0.5 text-[10px] text-accent-ink disabled:opacity-40"
          disabled={!newFact.trim()}
          onClick={() => void addFact()}
        >
          Add
        </button>
      </div>

      <div className="mt-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {loading && <p className="text-[10px] text-faint">Loading…</p>}
        {!loading && filtered.length === 0 && (
          <p className="text-[10px] text-faint">No memory facts yet.</p>
        )}
        {filtered.map((f) => (
          <div key={f.id} className="group rounded border border-line bg-canvas/60 p-2 text-[11px]">
            {editingId === f.id ? (
              <div className="flex flex-col gap-1">
                <textarea
                  autoFocus
                  className="w-full resize-none rounded border border-accent bg-canvas px-2 py-1 text-[11px]"
                  rows={3}
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void saveEdit(f.id);
                    if (e.key === "Escape") setEditingId(null);
                  }}
                />
                <div className="flex gap-1 justify-end">
                  <button type="button" className="text-[10px] text-muted hover:text-ink" onClick={() => setEditingId(null)}>Cancel</button>
                  <button type="button" className="text-[10px] text-accent" onClick={() => void saveEdit(f.id)}>Save</button>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-1">
                <span className="flex-1 leading-4 whitespace-pre-wrap">{f.fact}</span>
                <div className={cn("flex shrink-0 gap-0.5 opacity-0 group-hover:opacity-100")}>
                  <button
                    type="button"
                    title="Edit"
                    className="text-[10px] text-faint hover:text-ink"
                    onClick={() => { setEditingId(f.id); setEditText(f.fact); }}
                  >✎</button>
                  <button
                    type="button"
                    title="Delete"
                    className="text-[10px] text-faint hover:text-danger"
                    onClick={() => void deleteFact(f.id)}
                  >×</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
