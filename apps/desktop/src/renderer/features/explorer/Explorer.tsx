import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { DirectoryEntry } from "@harbor/contracts";
import { getDesktop } from "../../desktop/bridge";
import { flattenTree } from "../../lib/tree";
import { outlineSymbols } from "../../../shared/outline";
import { activeEditor } from "../editor/editor-handle";
import { useEditorStore } from "../../store/editor-store";
import { useWorkspaceStore } from "../../store/workspace-store";
import { FileTree } from "./FileTree";

// Windows-invalid filename characters
const INVALID_WIN = /[\\/:*?"<>|]/;

function validateName(name: string, siblings: string[]): string | null {
  if (!name.trim()) return "Name cannot be empty.";
  if (INVALID_WIN.test(name)) return "Name contains invalid characters (\\ / : * ? \" < > |).";
  if (siblings.map((s) => s.toLowerCase()).includes(name.toLowerCase())) return "A file or folder with that name already exists.";
  return null;
}

export function Explorer() {
  const session = useWorkspaceStore((state) => state.session);
  const listings = useWorkspaceStore((state) => state.listings);
  const expanded = useWorkspaceStore((state) => state.expanded);
  const selected = useWorkspaceStore((state) => state.selected);
  const toggle = useWorkspaceStore((state) => state.toggle);
  const select = useWorkspaceStore((state) => state.select);
  const navigate = useNavigate();
  // Inline creation state: { kind, parentPath }
  const [inlineCreate, setInlineCreate] = useState<{ kind: "file" | "directory"; parentPath: string } | null>(null);
  const [inlineName, setInlineName] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [renameEntry, setRenameEntry] = useState<DirectoryEntry | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);
  const nodes = useMemo(
    () => flattenTree(listings, new Set(expanded)),
    [listings, expanded],
  );
  const root = listings[""];

  function startInlineCreate(kind: "file" | "directory", parentPath: string) {
    setInlineCreate({ kind, parentPath });
    setInlineName("");
    setInlineError(null);
    // Expand the parent folder so the inline input appears inside it
    if (parentPath && !expanded.includes(parentPath)) {
      void toggle(parentPath);
    }
    setTimeout(() => inlineInputRef.current?.focus(), 50);
  }

  async function commitInlineCreate() {
    if (!inlineCreate || !session) return;
    const siblings = (listings[inlineCreate.parentPath]?.entries ?? []).map((e) => e.name);
    const err = validateName(inlineName, siblings);
    if (err) { setInlineError(err); return; }
    const target = inlineCreate.parentPath ? `${inlineCreate.parentPath}/${inlineName}` : inlineName;
    try {
      await getDesktop().createEntry(session.rootId, target, inlineCreate.kind);
      setInlineCreate(null);
      await useWorkspaceStore.getState().load(inlineCreate.parentPath);
      if (inlineCreate.kind === "file") {
        await useEditorStore.getState().openFile(session.rootId, target);
        navigate("/workspace");
      }
    } catch (e) {
      setInlineError(e instanceof Error ? e.message : "Could not create.");
    }
  }

  async function commitRename() {
    if (!renameEntry || !session) return;
    const parentPath = renameEntry.relativePath.includes("/")
      ? renameEntry.relativePath.slice(0, renameEntry.relativePath.lastIndexOf("/"))
      : "";
    const siblings = (listings[parentPath]?.entries ?? [])
      .filter((e) => e.relativePath !== renameEntry.relativePath)
      .map((e) => e.name);
    const err = validateName(renameName, siblings);
    if (err) { setRenameError(err); return; }
    const target = parentPath ? `${parentPath}/${renameName}` : renameName;
    try {
      await getDesktop().renameEntry(session.rootId, renameEntry.relativePath, target, true);
      // Update open tabs that reference the renamed file
      const { languageFromPath } = await import("../../../main/file-service").catch(() => ({ languageFromPath: () => "plaintext" }));
      useEditorStore.getState().handleExternalRename(
        renameEntry.relativePath,
        target,
        useEditorStore.getState().buffers[renameEntry.relativePath]?.text ?? "",
        typeof languageFromPath === "function" ? languageFromPath(target) : "plaintext",
      );
      setRenameEntry(null);
      await useWorkspaceStore.getState().load(parentPath);
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : "Could not rename.");
    }
  }

  async function handleDelete(entry: DirectoryEntry) {
    if (!session) return;
    if (!window.confirm(`Move "${entry.name}" to the Recycle Bin?`)) return;
    try {
      await getDesktop().deleteEntry(session.rootId, entry.relativePath, true);
      useEditorStore.getState().handleExternalDelete(entry.relativePath);
      const parentPath = entry.relativePath.includes("/")
        ? entry.relativePath.slice(0, entry.relativePath.lastIndexOf("/"))
        : "";
      await useWorkspaceStore.getState().load(parentPath);
    } catch (e) {
      useWorkspaceStore.getState().setNotice({ tone: "warning", message: e instanceof Error ? e.message : "Delete failed." });
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 items-center px-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
        <span className="flex-1 truncate">{session ? session.name : "Explorer"}</span>
        {session ? (
          <div className="flex items-center gap-0.5">
            <TitleButton
              label="New File"
              title="New File"
              onClick={() => {
                const sel = useWorkspaceStore.getState().selected;
                const entry = sel ? nodes.find((n) => n.entry.relativePath === sel) : null;
                const parent = entry?.entry.kind === "directory" ? entry.entry.relativePath : (sel?.includes("/") ? sel.slice(0, sel.lastIndexOf("/")) : "");
                startInlineCreate("file", parent ?? "");
              }}
            >
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor"><path d="M9 1H3a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V5l-5-4zm0 1.5L12.5 6H9V2.5zM3 14V2h5v5h5v7H3z"/><path d="M7.5 8.5h1v2h2v1h-2v2h-1v-2h-2v-1h2z"/></svg>
            </TitleButton>
            <TitleButton
              label="New Folder"
              title="New Folder"
              onClick={() => {
                const sel = useWorkspaceStore.getState().selected;
                const entry = sel ? nodes.find((n) => n.entry.relativePath === sel) : null;
                const parent = entry?.entry.kind === "directory" ? entry.entry.relativePath : (sel?.includes("/") ? sel.slice(0, sel.lastIndexOf("/")) : "");
                startInlineCreate("directory", parent ?? "");
              }}
            >
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor"><path d="M14.5 3H7.707L6.354 1.646A.5.5 0 0 0 6 1.5H1.5A1.5 1.5 0 0 0 0 3v10a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 16 13V4.5A1.5 1.5 0 0 0 14.5 3zM7.5 9.5h2v2h1v-2h2v-1h-2v-2h-1v2h-2v1z"/></svg>
            </TitleButton>
            <TitleButton label="Refresh" title="Refresh Explorer" onClick={() => void useWorkspaceStore.getState().load("")}>
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor"><path d="M13.451 5.609l-.579-.939-1.068.812-.076.094c-.335-.43-.719-.822-1.145-1.165C9.537 3.498 8.289 3 7 3c-1.387 0-2.693.537-3.676 1.512A5.08 5.08 0 0 0 1.8 8c0 1.374.537 2.667 1.512 3.641A5.08 5.08 0 0 0 7 13c1.374 0 2.667-.537 3.641-1.512A5.08 5.08 0 0 0 12.2 8h-1.2c0 1.065-.415 2.066-1.168 2.82A3.977 3.977 0 0 1 7 12a3.977 3.977 0 0 1-2.832-1.18A3.977 3.977 0 0 1 3 8c0-1.065.415-2.066 1.168-2.82A3.977 3.977 0 0 1 7 4c1.065 0 2.066.415 2.82 1.168.122.122.236.25.342.384l-1.254.955 2.254 1.302.289-2.2z"/></svg>
            </TitleButton>
            <TitleButton label="Collapse All" title="Collapse All" onClick={() => useWorkspaceStore.setState({ expanded: [] })}>
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor"><path d="M9 9H4v1h5V9zm0-4H4v1h5V5zM4 14h5v-1H4v1zm9-9h-2V3h-1v2H8v1h2v2h1V6h2V5zm-2 6h-1v2H8v1h2v2h1v-2h2v-1h-2v-2z"/></svg>
            </TitleButton>
          </div>
        ) : null}
      </div>
      {!session ? (
        <p className="px-3 text-sm text-muted">Open a folder to browse it. Git is not required.</p>
      ) : root?.loading && root.entries.length === 0 ? (
        <p className="px-3 text-sm text-muted">Loading the folder…</p>
      ) : root?.error ? (
        <p className="px-3 text-sm text-danger">{root.error}</p>
      ) : root && root.entries.length === 0 ? (
        <p className="px-3 text-sm text-muted">This folder has no visible files.</p>
      ) : (
        <FileTree
          rootId={session.rootId}
          nodes={nodes}
          selected={selected}
          truncated={Boolean(root?.truncated)}
          inlineCreate={inlineCreate}
          inlineName={inlineName}
          inlineError={inlineError}
          inlineInputRef={inlineInputRef}
          onInlineNameChange={(v) => { setInlineName(v); setInlineError(null); }}
          onInlineCommit={() => void commitInlineCreate()}
          onInlineCancel={() => setInlineCreate(null)}
          renameEntry={renameEntry}
          renameName={renameName}
          renameError={renameError}
          onRenameChange={(v) => { setRenameName(v); setRenameError(null); }}
          onRenameCommit={() => void commitRename()}
          onRenameCancel={() => setRenameEntry(null)}
          onSelect={(entry) => {
            select(entry.relativePath);
            if (entry.kind === "directory") {
              void toggle(entry.relativePath);
              return;
            }
            if (entry.kind === "file") {
              void useEditorStore.getState().openFile(session.rootId, entry.relativePath);
              navigate("/workspace");
            }
          }}
          onToggle={(entry) => void toggle(entry.relativePath)}
          onPin={(entry) => {
            const state = useEditorStore.getState();
            useEditorStore.setState({
              pinned: state.pinned.includes(entry.relativePath) ? state.pinned : [...state.pinned, entry.relativePath],
              preview: null,
            });
          }}
          onMove={(from, directory) => {
            const name = from.split("/").pop() ?? from;
            const target = `${directory}/${name}`;
            if (!window.confirm(`Move ${from} to ${target}?`)) return;
            void getDesktop().renameEntry(session.rootId, from, target, true).then(() => useWorkspaceStore.getState().load(""));
          }}
          onNewFile={(entry) => startInlineCreate("file", entry.kind === "directory" ? entry.relativePath : (entry.relativePath.includes("/") ? entry.relativePath.slice(0, entry.relativePath.lastIndexOf("/")) : ""))}
          onNewFolder={(entry) => startInlineCreate("directory", entry.kind === "directory" ? entry.relativePath : (entry.relativePath.includes("/") ? entry.relativePath.slice(0, entry.relativePath.lastIndexOf("/")) : ""))}
          onRename={(entry) => { setRenameEntry(entry); setRenameName(entry.name); setRenameError(null); }}
          onDelete={(entry) => void handleDelete(entry)}
          onOpenInTerminal={(entry) => {
            const parentPath = entry.kind === "directory" ? entry.relativePath : (entry.relativePath.includes("/") ? entry.relativePath.slice(0, entry.relativePath.lastIndexOf("/")) : "");
            useWorkspaceStore.getState().setNotice({ tone: "info", message: `Open terminal at: ${parentPath || "(root)"}` });
            import("../../store/ui-store").then(({ useUiStore }) => {
              useUiStore.getState().setPanel("terminal");
            }).catch(() => undefined);
          }}
        />
      )}
      <Outline />
    </div>
  );
}

function TitleButton({ label, title, onClick, children }: { label: string; title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Outline() {
  const active = useEditorStore((state) => state.active);
  const text = useEditorStore((state) => (state.active ? state.buffers[state.active]?.text : ""));
  const symbols = outlineSymbols(text ?? "");
  if (!active || symbols.length === 0) return null;
  return (
    <div className="max-h-40 overflow-auto border-t border-line" data-testid="outline">
      <p className="px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Outline</p>
      {symbols.map((symbol) => (
        <button
          key={`${symbol.kind}-${symbol.name}-${symbol.line}`}
          type="button"
          className="block w-full truncate px-3 py-0.5 text-left text-xs hover:bg-black/5"
          onClick={() => {
            const editor = activeEditor();
            editor?.setPosition?.({ lineNumber: symbol.line, column: 1 });
            editor?.revealLine?.(symbol.line);
          }}
        >
          {symbol.kind} {symbol.name}
        </button>
      ))}
    </div>
  );
}
