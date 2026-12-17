/**
 * Notepads — saved reusable context snippets stored in localStorage.
 */
import { useState } from "react";

export interface Notepad {
  id: string;
  title: string;
  content: string;
  createdAt: number;
}

const STORAGE_KEY = "harbor-notepads";

export function loadNotepads(): Notepad[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Notepad[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveNotepads(pads: Notepad[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(pads));
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function NotepadsView() {
  const [pads, setPads] = useState<Notepad[]>(loadNotepads);
  const [selected, setSelected] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);

  function selectPad(pad: Notepad): void {
    setSelected(pad.id);
    setTitle(pad.title);
    setContent(pad.content);
    setDirty(false);
  }

  function newPad(): void {
    const pad: Notepad = { id: makeId(), title: "New notepad", content: "", createdAt: Date.now() };
    const next = [...pads, pad];
    setPads(next);
    saveNotepads(next);
    selectPad(pad);
  }

  function save(): void {
    if (!selected) return;
    const next = pads.map((p) => p.id === selected ? { ...p, title, content } : p);
    setPads(next);
    saveNotepads(next);
    setDirty(false);
  }

  function deletePad(id: string): void {
    const next = pads.filter((p) => p.id !== id);
    setPads(next);
    saveNotepads(next);
    if (selected === id) {
      setSelected(null);
      setTitle("");
      setContent("");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm" data-testid="notepads-view">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Notepads</span>
        <button
          type="button"
          aria-label="New notepad"
          className="rounded border border-line px-1.5 py-0.5 text-[11px] hover:text-ink"
          onClick={newPad}
        >
          +
        </button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-36 shrink-0 flex-col overflow-y-auto border-r border-line">
          {pads.length === 0 && (
            <p className="px-2 py-2 text-[11px] text-faint">No notepads yet.</p>
          )}
          {pads.map((pad) => (
            <div
              key={pad.id}
              className={`group flex cursor-pointer items-center justify-between px-2 py-1.5 text-[11px] ${selected === pad.id ? "bg-accent/10 text-ink" : "text-muted hover:bg-hover"}`}
              onClick={() => selectPad(pad)}
            >
              <span className="truncate">{pad.title}</span>
              <button
                type="button"
                aria-label="Delete notepad"
                className="ml-1 hidden text-faint hover:text-danger group-hover:block"
                onClick={(e) => { e.stopPropagation(); deletePad(pad.id); }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        {selected ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-2">
            <input
              aria-label="Notepad title"
              className="h-7 rounded border border-line bg-canvas px-2 text-xs font-medium"
              value={title}
              onChange={(e) => { setTitle(e.target.value); setDirty(true); }}
            />
            <textarea
              aria-label="Notepad content"
              className="min-h-0 flex-1 resize-none rounded border border-line bg-canvas px-2 py-1.5 text-xs leading-5 focus:border-accent"
              value={content}
              onChange={(e) => { setContent(e.target.value); setDirty(true); }}
              placeholder="Write reusable context here. @ this notepad in the chat composer to inject it."
            />
            <div className="flex justify-end">
              <button
                type="button"
                className="rounded bg-accent px-3 py-1 text-xs text-accent-ink disabled:opacity-40"
                onClick={save}
                disabled={!dirty}
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-faint">
            Select or create a notepad.
          </div>
        )}
      </div>
    </div>
  );
}
