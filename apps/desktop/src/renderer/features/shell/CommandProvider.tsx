import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { desktopAvailable, getDesktop } from "../../desktop/bridge";
import { activeEditor } from "../editor/editor-handle";
import { enterProject } from "../explorer/session";
import { useEditorSettings } from "../../store/editor-settings-store";
import { clampZoom } from "../../../shared/editor-settings";
import { outlineSymbols } from "../../../shared/outline";
import { useEditorStore } from "../../store/editor-store";
import { eventToChord, runCommand, type Command } from "../../lib/commands";
import { useUiStore } from "../../store/ui-store";
import { useWorkspaceStore } from "../../store/workspace-store";
import { useChatStore } from "../../store/chat-store";
import { CommandPalette } from "./CommandPalette";

export function CommandProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const theme = useUiStore((state) => state.theme);

  const commands = useMemo<Command[]>(
    () => [
      {
        id: "file.openFolder",
        title: "Open Folder",
        category: "File",
        chord: "mod+o",
        keywords: "project",
        run: async () => {
          const session = await getDesktop().openProject();
          if (!session) return;
          await enterProject(session);
          navigate("/workspace");
        },
      },
      {
        id: "project.close",
        title: "Close Folder",
        category: "File",
        chord: "mod+shift+w",
        when: () => useWorkspaceStore.getState().session !== null,
        run: async () => {
          await useWorkspaceStore.getState().clear();
          navigate("/");
        },
      },
      {
        id: "view.commandPalette",
        title: "Show Command Palette",
        category: "View",
        chord: "mod+shift+p",
        keywords: "commands",
        run: () => useUiStore.getState().setPaletteOpen(!useUiStore.getState().paletteOpen),
      },
      {
        id: "view.explorer",
        title: "Show Explorer",
        category: "View",
        chord: "mod+shift+e",
        run: () => useUiStore.getState().setActivity("explorer"),
      },
      {
        id: "view.search",
        title: "Show Search",
        category: "View",
        chord: "mod+shift+f",
        run: () => useUiStore.getState().setActivity("search"),
      },
      {
        id: "view.models",
        title: "Show Models",
        category: "View",
        chord: "mod+shift+m",
        keywords: "models download ollama",
        run: () => useUiStore.getState().setActivity("models"),
      },
      {
        id: "view.chat",
        title: "Toggle AI Chat Panel",
        category: "View",
        chord: "mod+shift+l",
        keywords: "chat ai assistant",
        run: () => {
          const store = useChatStore.getState();
          store.setChatPanelOpen(!store.chatPanelOpen);
        },
      },
      {
        id: "chat.new",
        title: "New Chat",
        category: "Chat",
        chord: "mod+l",
        keywords: "chat new session",
        run: () => {
          useChatStore.getState().newSession();
          useChatStore.getState().setChatPanelOpen(true);
        },
      },
      {
        id: "view.bots",
        title: "Show Bots",
        category: "View",
        chord: "mod+shift+b",
        keywords: "bots custom agents",
        run: () => useUiStore.getState().setActivity("bots"),
      },
      {
        id: "view.mcp",
        title: "Show MCP Servers",
        category: "View",
        chord: "mod+shift+u",
        keywords: "mcp model context protocol servers tools",
        run: () => useUiStore.getState().setActivity("mcp"),
      },
      {
        id: "view.source",
        title: "Show Source Control",
        category: "View",
        chord: "mod+shift+g",
        keywords: "git branch commit",
        run: () => useUiStore.getState().setActivity("source"),
      },
      {
        id: "view.settings",
        title: "Open Settings",
        category: "View",
        chord: "mod+,",
        keywords: "preferences theme",
        run: () => useUiStore.getState().setActivity("settings"),
      },
      {
        id: "view.toggleSidebar",
        title: "Toggle Sidebar",
        category: "View",
        chord: "mod+b",
        run: () => useUiStore.getState().setSidebarVisible(!useUiStore.getState().sidebarVisible),
      },
      {
        id: "view.togglePanel",
        title: "Toggle Panel",
        category: "View",
        chord: "mod+j",
        run: () => useUiStore.getState().setPanelVisible(!useUiStore.getState().panelVisible),
      },
      {
        id: "theme.toggle",
        title: theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme",
        category: "View",
        keywords: "theme color appearance dark light",
        run: () => {
          const next = useUiStore.getState().theme === "dark" ? "light" : "dark";
          useUiStore.getState().setTheme(next);
          void useEditorSettings.getState().update({ theme: next });
        },
      },
      {
        id: "view.welcome",
        title: "Show Welcome",
        category: "View",
        keywords: "start",
        run: () => {
          useUiStore.getState().setActivity("explorer");
          navigate("/");
        },
      },
      {
        id: "file.save",
        title: "Save",
        category: "File",
        chord: "mod+s",
        when: () => useEditorStore.getState().active !== null,
        run: async () => {
          const rootId = useWorkspaceStore.getState().session?.rootId;
          if (rootId) await useEditorStore.getState().save(rootId);
        },
      },
      {
        id: "editor.format",
        title: "Format Document",
        category: "Editor",
        chord: "mod+shift+i",
        when: () => useEditorStore.getState().active !== null,
        run: async () => {
          const rootId = useWorkspaceStore.getState().session?.rootId;
          const current = useEditorStore.getState().active;
          const buffer = current ? useEditorStore.getState().buffers[current] : undefined;
          if (!rootId || !current || !buffer) return;
          const support = await getDesktop().languageSupport(rootId, current);
          if (support.mode === "builtin") {
            await activeEditor()?.getAction("editor.action.formatDocument")?.run();
            return;
          }
          if (support.mode === "none") {
            useEditorStore.getState().setNotice(support.detail);
            return;
          }
          const result = await getDesktop().formatFile(rootId, current, buffer.text);
          if (result.text !== undefined) {
            useEditorStore.getState().edit(current, result.text);
            activeEditor()?.setValue(result.text);
          }
          if (result.message) useEditorStore.getState().setNotice(result.message);
        },
      },
      {
        id: "editor.definition",
        title: "Go to Definition",
        category: "Editor",
        when: () => useEditorStore.getState().active !== null,
        run: async () => {
          const rootId = useWorkspaceStore.getState().session?.rootId;
          const current = useEditorStore.getState().active;
          const buffer = current ? useEditorStore.getState().buffers[current] : undefined;
          if (!rootId || !current || !buffer) return;
          const support = await getDesktop().languageSupport(rootId, current);
          if (support.mode === "builtin") {
            await activeEditor()?.getAction("editor.action.revealDefinition")?.run();
            return;
          }
          if (support.mode === "none") {
            useEditorStore.getState().setNotice(support.detail);
            return;
          }
          const position = activeEditor()?.getPosition();
          const result = await getDesktop().defineSymbol(rootId, current, position?.lineNumber ?? 1, position?.column ?? 1, buffer.text);
          if ("relativePath" in result) {
            await useEditorStore.getState().openFile(rootId, result.relativePath);
            useEditorStore.getState().setNotice(`Definition at ${result.relativePath}:${result.line}`);
          } else if (result.message) {
            useEditorStore.getState().setNotice(result.message);
          }
        },
      },
      {
        id: "editor.references",
        title: "Find References",
        category: "Editor",
        when: () => useEditorStore.getState().active !== null,
        run: async () => {
          const rootId = useWorkspaceStore.getState().session?.rootId;
          const current = useEditorStore.getState().active;
          const buffer = current ? useEditorStore.getState().buffers[current] : undefined;
          if (!rootId || !current || !buffer) return;
          const support = await getDesktop().languageSupport(rootId, current);
          if (support.mode !== "server") {
            if (support.mode === "builtin") await activeEditor()?.getAction("editor.action.referenceSearch.trigger")?.run();
            else useEditorStore.getState().setNotice(support.detail);
            return;
          }
          const position = activeEditor()?.getPosition();
          const result = await getDesktop().findReferences(rootId, current, position?.lineNumber ?? 1, position?.column ?? 1, buffer.text);
          if (Array.isArray(result)) useEditorStore.getState().setNotice(result.map((item) => `${item.relativePath}:${item.line}`).join(", ") || "No references.");
          else if (result.message) useEditorStore.getState().setNotice(result.message);
        },
      },
      {
        id: "editor.rename",
        title: "Rename Symbol",
        category: "Editor",
        when: () => useEditorStore.getState().active !== null,
        run: async () => {
          const rootId = useWorkspaceStore.getState().session?.rootId;
          const current = useEditorStore.getState().active;
          const buffer = current ? useEditorStore.getState().buffers[current] : undefined;
          if (!rootId || !current || !buffer) return;
          const support = await getDesktop().languageSupport(rootId, current);
          if (support.mode === "builtin") {
            await activeEditor()?.getAction("editor.action.rename")?.run();
            return;
          }
          if (support.mode === "none") {
            useEditorStore.getState().setNotice(support.detail);
            return;
          }
          const newName = window.prompt("New name");
          if (!newName) return;
          const position = activeEditor()?.getPosition();
          const result = await getDesktop().renameSymbol(rootId, current, position?.lineNumber ?? 1, position?.column ?? 1, newName, buffer.text);
          if (result.text !== undefined) {
            useEditorStore.getState().edit(current, result.text);
            activeEditor()?.setValue(result.text);
          }
          if (result.message) useEditorStore.getState().setNotice(result.message);
        },
      },
      {
        id: "editor.blame",
        title: "Blame Current Line",
        category: "Editor",
        when: () => useEditorStore.getState().active !== null,
        run: async () => {
          const rootId = useWorkspaceStore.getState().session?.rootId;
          const current = useEditorStore.getState().active;
          if (!rootId || !current) return;
          const line = activeEditor()?.getPosition()?.lineNumber ?? 1;
          const blame = await getDesktop().gitBlame(rootId, current);
          const entry = blame[line - 1];
          useEditorStore.getState().setNotice(entry ? `${entry.author}: ${entry.summary}` : "No blame for this line.");
        },
      },
      {
        id: "editor.diff",
        title: "Compare with Last Snapshot",
        category: "Editor",
        when: () => useEditorStore.getState().active !== null,
        run: async () => {
          const rootId = useWorkspaceStore.getState().session?.rootId;
          const current = useEditorStore.getState().active;
          if (!rootId || !current) return;
          const snapshots = await getDesktop().listSnapshots(rootId, current);
          const latest = snapshots[0];
          if (!latest) {
            useEditorStore.getState().setNotice("No snapshot yet. Save or edit the file first.");
            return;
          }
          useEditorStore.getState().setDiff(await getDesktop().readSnapshot(rootId, latest.id));
        },
      },
      {
        id: "editor.revert",
        title: "Revert to Last Snapshot",
        category: "Editor",
        when: () => useEditorStore.getState().active !== null,
        run: async () => {
          const rootId = useWorkspaceStore.getState().session?.rootId;
          const current = useEditorStore.getState().active;
          if (!rootId || !current) return;
          const snapshots = await getDesktop().listSnapshots(rootId, current);
          const latest = snapshots[0];
          if (!latest) {
            useEditorStore.getState().setNotice("No snapshot yet.");
            return;
          }
          const restored = await getDesktop().restoreSnapshot(rootId, latest.id);
          useEditorStore.getState().remember(restored);
        },
      },
      {
        id: "view.zoomIn",
        title: "Zoom In",
        category: "View",
        chord: "mod+=",
        run: () => void useEditorSettings.getState().setZoom(clampZoom(useEditorSettings.getState().zoomFactor + 0.1)),
      },
      {
        id: "view.zoomOut",
        title: "Zoom Out",
        category: "View",
        chord: "mod+-",
        run: () => void useEditorSettings.getState().setZoom(clampZoom(useEditorSettings.getState().zoomFactor - 0.1)),
      },
      {
        id: "view.zoomReset",
        title: "Reset Zoom",
        category: "View",
        chord: "mod+0",
        run: () => void useEditorSettings.getState().setZoom(1),
      },
      {
        id: "view.fullScreen",
        title: "Toggle Full Screen",
        category: "View",
        run: () => undefined,
      },
      {
        id: "view.zen",
        title: "Zen Mode",
        category: "View",
        run: () => useUiStore.getState().setZenMode(!useUiStore.getState().zenMode),
      },
      {
        id: "view.toggleActivityBar",
        title: "Toggle Activity Bar",
        category: "View",
        run: () => useUiStore.getState().setActivityBarVisible(!useUiStore.getState().activityBarVisible),
      },
      {
        id: "view.splitRight",
        title: "Split Editor Right",
        category: "View",
        chord: "mod+\\",
        run: () => useEditorStore.setState({ split: "right", secondary: useEditorStore.getState().active }),
      },
      {
        id: "view.splitDown",
        title: "Split Editor Down",
        category: "View",
        run: () => useEditorStore.setState({ split: "down", secondary: useEditorStore.getState().active }),
      },
      {
        id: "view.unsplit",
        title: "Single Editor",
        category: "View",
        run: () => useEditorStore.setState({ split: null, secondary: null }),
      },
      {
        id: "go.quickOpen",
        title: "Quick Open",
        category: "Go",
        chord: "mod+p",
        run: () => useUiStore.getState().setQuickMode("files"),
      },
      {
        id: "go.line",
        title: "Go to Line",
        category: "Go",
        chord: "mod+g",
        run: () => useUiStore.getState().setQuickMode("line"),
      },
      {
        id: "go.symbol",
        title: "Go to Symbol",
        category: "Go",
        chord: "mod+shift+o",
        run: () => useUiStore.getState().setQuickMode("symbol"),
      },
      {
        id: "file.closeAll",
        title: "Close All Editors",
        category: "File",
        run: () => {
          for (const tab of [...useEditorStore.getState().tabs]) {
            if (!useEditorStore.getState().pinned.includes(tab)) useEditorStore.getState().discard(tab);
          }
        },
      },
      {
        id: "file.closeOthers",
        title: "Close Other Editors",
        category: "File",
        run: () => {
          const active = useEditorStore.getState().active;
          for (const tab of [...useEditorStore.getState().tabs]) {
            if (tab !== active && !useEditorStore.getState().pinned.includes(tab)) useEditorStore.getState().discard(tab);
          }
        },
      },
      {
        id: "file.pin",
        title: "Pin Editor",
        category: "File",
        run: () => {
          const active = useEditorStore.getState().active;
          if (!active) return;
          const pinned = useEditorStore.getState().pinned;
          useEditorStore.setState({
            pinned: pinned.includes(active) ? pinned : [...pinned, active],
            preview: null,
          });
        },
      },
      {
        id: "edit.find",
        title: "Find",
        category: "Edit",
        chord: "mod+f",
        run: () => void activeEditor()?.getAction("actions.find")?.run(),
      },
      {
        id: "edit.replace",
        title: "Replace",
        category: "Edit",
        chord: "mod+h",
        run: () => void activeEditor()?.getAction("editor.action.startFindReplaceAction")?.run(),
      },
      {
        id: "edit.undo",
        title: "Undo",
        category: "Edit",
        run: () => void activeEditor()?.getAction("undo")?.run(),
      },
      {
        id: "edit.redo",
        title: "Redo",
        category: "Edit",
        run: () => void activeEditor()?.getAction("redo")?.run(),
      },
      {
        id: "edit.comment",
        title: "Toggle Line Comment",
        category: "Edit",
        chord: "mod+/",
        run: () => void activeEditor()?.getAction("editor.action.commentLine")?.run(),
      },
      {
        id: "edit.format",
        title: "Format Document",
        category: "Edit",
        run: () => void activeEditor()?.getAction("editor.action.formatDocument")?.run(),
      },
      {
        id: "edit.copyLine",
        title: "Copy Line Down",
        category: "Edit",
        run: () => void activeEditor()?.getAction("editor.action.copyLinesDownAction")?.run(),
      },
      {
        id: "edit.moveLineUp",
        title: "Move Line Up",
        category: "Edit",
        run: () => void activeEditor()?.getAction("editor.action.moveLinesUpAction")?.run(),
      },
      {
        id: "edit.moveLineDown",
        title: "Move Line Down",
        category: "Edit",
        run: () => void activeEditor()?.getAction("editor.action.moveLinesDownAction")?.run(),
      },
      {
        id: "selection.cursorAbove",
        title: "Add Cursor Above",
        category: "Selection",
        run: () => void activeEditor()?.getAction("editor.action.insertCursorAbove")?.run(),
      },
      {
        id: "selection.cursorBelow",
        title: "Add Cursor Below",
        category: "Selection",
        run: () => void activeEditor()?.getAction("editor.action.insertCursorBelow")?.run(),
      },
      {
        id: "selection.column",
        title: "Column Selection",
        category: "Selection",
        run: () => void activeEditor()?.getAction("editor.action.insertCursorAtEndOfEachLineSelected")?.run(),
      },
      {
        id: "theme.highContrast",
        title: "High Contrast Theme",
        category: "View",
        run: () => {
          const next = useUiStore.getState().theme === "hc-dark" ? "dark" : "hc-dark";
          useUiStore.getState().setTheme(next);
          void useEditorSettings.getState().update({ theme: next });
        },
      },
      {
        id: "run.debug",
        title: "Start Debugging",
        category: "Run",
        run: () => useUiStore.getState().setActivity("debug"),
      },
      {
        id: "terminal.new",
        title: "New Terminal",
        category: "Terminal",
        run: () => {
          useUiStore.getState().setPanel("terminal");
        },
      },
      {
        id: "help.about",
        title: "About Harbor",
        category: "Help",
        run: () => useUiStore.getState().setAboutOpen(true),
      },
    ],
    [navigate, theme],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const chord = eventToChord(event);
      if (!chord) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing =
        Boolean(target?.closest("input, textarea")) && !target?.closest(".monaco-editor, [data-testid='command-palette'], [data-testid='quick-open']");
      if (typing && chord !== "mod+shift+p" && chord !== "mod+s") return;
      const bindings = useEditorSettings.getState().keybindings;
      const command = commands.find((item) => (bindings[item.id] || item.chord) === chord && (!item.when || item.when()));
      if (!command) return;
      if (useUiStore.getState().paletteOpen && command.id !== "view.commandPalette") return;
      event.preventDefault();
      runCommand(command);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commands]);

  useEffect(() => {
    void useEditorSettings.getState().hydrate();
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const current = useEditorSettings.getState().zoomFactor;
      void useEditorSettings.getState().setZoom(clampZoom(current + (event.deltaY < 0 ? 0.1 : -0.1)));
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (!desktopAvailable()) return;
    return getDesktop().onMenuCommand((id) => {
      const command = commands.find((item) => item.id === id);
      if (!command || (command.when && !command.when())) return;
      runCommand(command);
    });
  }, [commands]);

  return (
    <>
      {children}
      <CommandPalette commands={commands} />
      <QuickOpen />
    </>
  );
}

function QuickOpen() {
  const mode = useUiStore((state) => state.quickMode);
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => {
    if (mode !== "files") return;
    const session = useWorkspaceStore.getState().session;
    if (!session || !desktopAvailable()) return;
    void getDesktop().listProjectFiles(session.rootId).then(setFiles).catch(() => setFiles([]));
  }, [mode]);
  if (!mode) return null;
  const symbols = outlineSymbols(useEditorStore.getState().buffers[useEditorStore.getState().active ?? ""]?.text ?? "");
  const shown = mode === "files" ? files.filter((file) => file.toLowerCase().includes(query.toLowerCase())).slice(0, 40) : [];
  return (
    <div className="fixed left-1/2 top-16 z-40 w-[32rem] -translate-x-1/2 rounded-md border border-line bg-editor p-3 shadow-[var(--hb-shadow)]" data-testid="quick-open">
      <input
        autoFocus
        aria-label="Quick open"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") useUiStore.getState().setQuickMode(null);
          if (event.key === "Enter" && mode === "line") {
            const line = Number(query);
            activeEditor()?.setPosition?.({ lineNumber: line, column: 1 });
            activeEditor()?.revealLine?.(line);
            useUiStore.getState().setQuickMode(null);
          }
          if (event.key === "Enter" && mode === "files" && shown[0]) {
            const session = useWorkspaceStore.getState().session;
            if (session) void useEditorStore.getState().openFile(session.rootId, shown[0]);
            useUiStore.getState().setQuickMode(null);
          }
        }}
        placeholder={mode === "line" ? "Line number" : mode === "symbol" ? "Symbol" : "File name"}
        className="h-8 w-full rounded border border-line bg-canvas px-2 text-sm"
      />
      {mode === "symbol" ? (
        <ul className="mt-2 max-h-64 overflow-auto text-sm">
          {symbols.filter((symbol) => symbol.name.toLowerCase().includes(query.toLowerCase())).map((symbol) => (
            <li key={`${symbol.name}:${symbol.line}`}>
              <button
                type="button"
                className="block w-full px-2 py-1 text-left hover:bg-black/5"
                onClick={() => {
                  activeEditor()?.setPosition?.({ lineNumber: symbol.line, column: 1 });
                  activeEditor()?.revealLine?.(symbol.line);
                  useUiStore.getState().setQuickMode(null);
                }}
              >
                {symbol.kind} {symbol.name}:{symbol.line}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {mode === "files" ? (
        <ul className="mt-2 max-h-64 overflow-auto text-sm">
          {shown.map((file) => (
            <li key={file}>
              <button
                type="button"
                className="block w-full px-2 py-1 text-left hover:bg-black/5"
                onClick={() => {
                  const session = useWorkspaceStore.getState().session;
                  if (session) void useEditorStore.getState().openFile(session.rootId, file);
                  useUiStore.getState().setQuickMode(null);
                }}
              >
                {file}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
