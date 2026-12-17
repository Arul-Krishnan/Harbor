import { type KeyboardEvent, type RefObject } from "react";
import type { DirectoryEntry } from "@harbor/contracts";
import { FileIcon, FolderIcon } from "../../components/icons";
import { getDesktop } from "../../desktop/bridge";
import { cn } from "../../lib/format";
import type { FlatNode } from "../../lib/tree";
import { useState } from "react";

export function FileTree({
  rootId,
  nodes,
  selected,
  truncated,
  inlineCreate,
  inlineName,
  inlineError,
  inlineInputRef,
  onInlineNameChange,
  onInlineCommit,
  onInlineCancel,
  renameEntry,
  renameName,
  renameError,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onSelect,
  onToggle,
  onPin,
  onMove,
  onNewFile,
  onNewFolder,
  onRename,
  onDelete,
  onOpenInTerminal,
}: {
  rootId: string;
  nodes: FlatNode[];
  selected: string | null;
  truncated: boolean;
  inlineCreate?: { kind: "file" | "directory"; parentPath: string } | null;
  inlineName?: string;
  inlineError?: string | null;
  inlineInputRef?: RefObject<HTMLInputElement | null>;
  onInlineNameChange?: (v: string) => void;
  onInlineCommit?: () => void;
  onInlineCancel?: () => void;
  renameEntry?: DirectoryEntry | null;
  renameName?: string;
  renameError?: string | null;
  onRenameChange?: (v: string) => void;
  onRenameCommit?: () => void;
  onRenameCancel?: () => void;
  onSelect: (entry: DirectoryEntry) => void;
  onToggle: (entry: DirectoryEntry) => void;
  onPin?: (entry: DirectoryEntry) => void;
  onMove?: (from: string, directory: string) => void;
  onNewFile?: (entry: DirectoryEntry) => void;
  onNewFolder?: (entry: DirectoryEntry) => void;
  onRename?: (entry: DirectoryEntry) => void;
  onDelete?: (entry: DirectoryEntry) => void;
  onOpenInTerminal?: (entry: DirectoryEntry) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; entry: DirectoryEntry } | null>(null);

  // Find the depth of the inline-create parent to indent the input correctly
  const inlineDepth = inlineCreate
    ? (nodes.find((n) => n.entry.relativePath === inlineCreate.parentPath)?.depth ?? 0) + 1
    : 0;

  return (
    <div
      data-testid="file-tree"
      role="tree"
      aria-label="Project files"
      tabIndex={0}
      className="min-h-0 flex-1 overflow-auto py-1 outline-none"
      onKeyDown={(event) => {
        if (renameEntry) {
          if (event.key === "Escape") onRenameCancel?.();
          return;
        }
        if (inlineCreate) {
          if (event.key === "Escape") onInlineCancel?.();
          return;
        }
        onTreeKey(event, nodes, selected, onSelect, onToggle);
        if (event.key === "F2" && selected) {
          const entry = nodes.find((n) => n.entry.relativePath === selected)?.entry;
          if (entry) onRename?.(entry);
        }
        if (event.key === "Delete" && selected) {
          const entry = nodes.find((n) => n.entry.relativePath === selected)?.entry;
          if (entry) onDelete?.(entry);
        }
      }}
      onMouseDown={() => setMenu(null)}
    >
      {nodes.map((node) => {
        const active = selected === node.entry.relativePath;
        const isRenaming = renameEntry?.relativePath === node.entry.relativePath;

        return (
          <div key={node.entry.relativePath}>
            <div
              role="treeitem"
              aria-expanded={node.entry.kind === "directory" ? node.expanded : undefined}
              aria-selected={active}
              className="flex h-7 cursor-pointer items-center gap-1 pr-2 text-sm text-ink"
              style={{ paddingLeft: 8 + node.depth * 14, background: active ? "var(--hb-active)" : undefined }}
              draggable
              onDragStart={(event) => event.dataTransfer.setData("text/plain", node.entry.relativePath)}
              onDragOver={(event) => {
                if (node.entry.kind === "directory") event.preventDefault();
              }}
              onDrop={(event) => {
                if (node.entry.kind !== "directory") return;
                event.preventDefault();
                const from = event.dataTransfer.getData("text/plain");
                if (from) onMove?.(from, node.entry.relativePath);
              }}
              onClick={() => !isRenaming && onSelect(node.entry)}
              onDoubleClick={() => {
                if (node.entry.kind === "file") onPin?.(node.entry);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                onSelect(node.entry);
                setMenu({ x: event.clientX, y: event.clientY, entry: node.entry });
              }}
            >
              {node.entry.kind === "directory" ? (
                <button
                  type="button"
                  aria-label={node.expanded ? `Collapse ${node.entry.name}` : `Expand ${node.entry.name}`}
                  className="grid h-5 w-5 place-items-center text-faint"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggle(node.entry);
                  }}
                >
                  <span className={cn("inline-block text-[10px]", node.expanded && "rotate-90")}>▶</span>
                </button>
              ) : (
                <span className="w-5" />
              )}
              {node.entry.kind === "directory" ? (
                <FolderIcon className="h-4 w-4 text-accent" />
              ) : (
                <FileIcon className={cn("h-4 w-4", fileIconTone(node.entry.name, node.entry.kind === "symlink"))} />
              )}
              {isRenaming ? (
                <input
                  autoFocus
                  className="h-5 min-w-0 flex-1 rounded border border-accent bg-canvas px-1 text-xs"
                  value={renameName ?? ""}
                  onChange={(e) => onRenameChange?.(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.preventDefault(); onRenameCommit?.(); }
                    if (e.key === "Escape") onRenameCancel?.();
                  }}
                  onBlur={() => onRenameCancel?.()}
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <span className="truncate">{node.entry.name}</span>
              )}
              {node.loading ? <span className="ml-auto text-[10px] text-faint">…</span> : null}
            </div>
            {renameError && isRenaming && (
              <p className="px-3 text-[10px] text-danger">{renameError}</p>
            )}
            {/* Inline create input appears after the parent folder row */}
            {inlineCreate && inlineCreate.parentPath === node.entry.relativePath && (
              <InlineCreateRow
                depth={inlineDepth}
                kind={inlineCreate.kind}
                value={inlineName ?? ""}
                error={inlineError ?? null}
                inputRef={inlineInputRef}
                onChange={onInlineNameChange ?? (() => undefined)}
                onCommit={onInlineCommit ?? (() => undefined)}
                onCancel={onInlineCancel ?? (() => undefined)}
              />
            )}
          </div>
        );
      })}
      {/* Inline create at root level (parentPath === "") */}
      {inlineCreate && inlineCreate.parentPath === "" && (
        <InlineCreateRow
          depth={0}
          kind={inlineCreate.kind}
          value={inlineName ?? ""}
          error={inlineError ?? null}
          inputRef={inlineInputRef}
          onChange={onInlineNameChange ?? (() => undefined)}
          onCommit={onInlineCommit ?? (() => undefined)}
          onCancel={onInlineCancel ?? (() => undefined)}
        />
      )}
      {truncated ? <p className="px-3 py-2 text-xs text-muted">Showing the first 5,000 entries.</p> : null}
      {menu ? (
        <div
          role="menu"
          className="fixed z-30 min-w-48 rounded-md border border-line bg-editor py-1 text-sm shadow-[var(--hb-shadow)]"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <MenuButton label="New File" onClick={() => { onNewFile?.(menu.entry); setMenu(null); }} />
          <MenuButton label="New Folder" onClick={() => { onNewFolder?.(menu.entry); setMenu(null); }} />
          <div className="my-1 border-t border-line" />
          <MenuButton label="Rename (F2)" onClick={() => { onRename?.(menu.entry); setMenu(null); }} />
          <MenuButton label="Delete" onClick={() => { onDelete?.(menu.entry); setMenu(null); }} />
          <div className="my-1 border-t border-line" />
          <MenuButton label="Copy Path" onClick={() => void copy(rootId, menu.entry, "absolute", () => setMenu(null))} />
          <MenuButton label="Copy Relative Path" onClick={() => void copy(rootId, menu.entry, "relative", () => setMenu(null))} />
          <MenuButton
            label="Reveal in File Explorer"
            onClick={() => {
              void getDesktop().showInFolder(rootId, menu.entry.relativePath);
              setMenu(null);
            }}
          />
          <MenuButton
            label="Open in Terminal"
            onClick={() => {
              onOpenInTerminal?.(menu.entry);
              setMenu(null);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function InlineCreateRow({
  depth,
  kind,
  value,
  error,
  inputRef,
  onChange,
  onCommit,
  onCancel,
}: {
  depth: number;
  kind: "file" | "directory";
  value: string;
  error: string | null;
  inputRef?: RefObject<HTMLInputElement | null>;
  onChange: (v: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  return (
    <div>
      <div
        className="flex h-7 items-center gap-1 pr-2"
        style={{ paddingLeft: 8 + depth * 14 }}
      >
        <span className="w-5" />
        {kind === "directory" ? (
          <FolderIcon className="h-4 w-4 text-accent" />
        ) : (
          <FileIcon className="h-4 w-4 text-muted" />
        )}
        <input
          ref={inputRef}
          autoFocus
          className="h-5 min-w-0 flex-1 rounded border border-accent bg-canvas px-1 text-xs"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); onCommit(); }
            if (e.key === "Escape") onCancel();
          }}
          onBlur={onCancel}
          placeholder={kind === "directory" ? "folder name" : "file name"}
        />
      </div>
      {error && <p className="px-3 text-[10px] text-danger">{error}</p>}
    </div>
  );
}

function MenuButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-left hover:bg-black/5" onClick={onClick}>
      {label}
    </button>
  );
}

async function copy(
  rootId: string,
  entry: DirectoryEntry,
  which: "absolute" | "relative",
  close: () => void,
): Promise<void> {
  await getDesktop().copyPath(rootId, entry.relativePath, which);
  close();
}

function fileIconTone(name: string, symlink: boolean): string {
  if (symlink) return "text-warning";
  const extension = name.includes(".") ? name.split(".").pop()?.toLowerCase() : "";
  if (extension === "ts" || extension === "tsx") return "text-sky-400";
  if (extension === "js" || extension === "jsx") return "text-amber-400";
  if (extension === "py") return "text-yellow-300";
  if (extension === "md") return "text-blue-300";
  if (extension === "json") return "text-emerald-400";
  if (extension === "css" || extension === "html") return "text-orange-300";
  return "text-muted";
}

function onTreeKey(
  event: KeyboardEvent<HTMLDivElement>,
  nodes: FlatNode[],
  selected: string | null,
  onSelect: (entry: DirectoryEntry) => void,
  onToggle: (entry: DirectoryEntry) => void,
) {
  const index = Math.max(0, nodes.findIndex((node) => node.entry.relativePath === selected));
  const current = nodes[index];
  if (!current) return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    const next = nodes[index + 1];
    if (next) onSelect(next.entry);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    const previous = nodes[index - 1];
    if (previous) onSelect(previous.entry);
  } else if (event.key === "ArrowRight" && current.entry.kind === "directory") {
    event.preventDefault();
    if (!current.expanded) onToggle(current.entry);
    else {
      const next = nodes[index + 1];
      if (next) onSelect(next.entry);
    }
  } else if (event.key === "ArrowLeft" && current.entry.kind === "directory" && current.expanded) {
    event.preventDefault();
    onToggle(current.entry);
  } else if (event.key === "Enter" && current.entry.kind === "directory") {
    event.preventDefault();
    onToggle(current.entry);
  }
}
