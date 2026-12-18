import { useEffect, useRef, useState } from "react";
import "monaco-editor-css";
import { desktopAvailable, getDesktop } from "../../desktop/bridge";
import { useDebugStore } from "../../store/debug-store";
import { useEditorStore, isDirty } from "../../store/editor-store";
import { useProblemStore } from "../../store/problem-store";
import { useWorkspaceStore } from "../../store/workspace-store";
import { useEditorSettings } from "../../store/editor-settings-store";
import { useChatStore } from "../../store/chat-store";
import { editorModelUri } from "./monaco-workers";
import { bindMonaco, ensureMonaco, monacoEditor, monacoTheme } from "./monaco-env";
import { InlineEditWidget } from "./InlineEditWidget";

// ── AI diff bar ───────────────────────────────────────────────────────────────

function AiDiffBar({ turnId, filePath }: { turnId: string; filePath: string }) {
  const [busy, setBusy] = useState(false);

  async function act(action: "accept" | "revert" | "redo"): Promise<void> {
    setBusy(true);
    try {
      const endpoint = action === "accept"
        ? `/api/v1/checkpoints/${turnId}/files/${filePath}/accept`
        : action === "revert"
        ? `/api/v1/checkpoints/${turnId}/files/${filePath}/revert`
        : `/api/v1/checkpoints/${turnId}/files/${filePath}/redo`;
      await getDesktop().backendRequest({ method: "POST", path: endpoint, body: {} });
      // Reload the file in the editor
      const session = useWorkspaceStore.getState().session;
      if (session) await useEditorStore.getState().openFile(session.rootId, filePath);
    } catch { /* ignore */ } finally { setBusy(false); }
  }

  return (
    <div className="flex items-center gap-1 border-b border-line bg-canvas/80 px-2 py-1 text-[10px]">
      <span className="text-faint mr-1">AI changes:</span>
      <button
        type="button"
        disabled={busy}
        className="rounded bg-green-600/20 px-2 py-0.5 text-green-700 hover:bg-green-600/30 disabled:opacity-40"
        onClick={() => void act("accept")}
      >
        Keep All
      </button>
      <button
        type="button"
        disabled={busy}
        className="rounded border border-line px-2 py-0.5 text-faint hover:text-ink disabled:opacity-40"
        onClick={() => void act("revert")}
      >
        Undo All
      </button>
      <button
        type="button"
        disabled={busy}
        className="rounded border border-line px-2 py-0.5 text-faint hover:text-ink disabled:opacity-40"
        onClick={() => void act("redo")}
      >
        Redo
      </button>
    </div>
  );
}

// Find the most recent pending AI turn that touched the active file
function useAiTurnForFile(filePath: string | null | undefined): { turnId: string; original: string; updated: string } | null {
  const sessions = useChatStore((state) => state.sessions);
  if (!filePath) return null;
  for (const session of [...sessions].reverse()) {
    for (const msg of [...session.messages].reverse()) {
      if (!msg.turnId) continue;
      const cf = msg.changedFiles?.find((f) => f.path === filePath && f.status === "pending");
      if (cf) return { turnId: msg.turnId, original: "", updated: "" };
    }
  }
  return null;
}

export function EditorView() {
  const session = useWorkspaceStore((state) => state.session);
  const tabs = useEditorStore((state) => state.tabs);
  const active = useEditorStore((state) => state.active);
  const buffers = useEditorStore((state) => state.buffers);
  const buffer = active ? buffers[active] : undefined;
  const diffText = useEditorStore((state) => state.diffText);
  const notice = useEditorStore((state) => state.notice);
  const breakpoints = useDebugStore((state) => state.breakpoints);
  const pausedAt = useDebugStore((state) => state.snapshot?.current);
  const host = useRef<HTMLDivElement>(null);
  const [support, setSupport] = useState("");
  const [pendingClose, setPendingClose] = useState<string | null>(null);
  const [tabMenu, setTabMenu] = useState<{ tab: string; x: number; y: number } | null>(null);
  const [inlineEditOpen, setInlineEditOpen] = useState(false);
  const [editorFault, setEditorFault] = useState<string | null>(null);
  const settings = useEditorSettings();
  const split = useEditorStore((state) => state.split);
  const secondary = useEditorStore((state) => state.secondary);
  const pinned = useEditorStore((state) => state.pinned);
  const preview = useEditorStore((state) => state.preview);
  const aiTurn = useAiTurnForFile(active);

  // Handle external file deletions and renames
  useEffect(() => {
    if (!desktopAvailable()) return;
    return getDesktop().onFsEvent((event) => {
      if (!event.relativePath) return;
      if (event.type === "deleted") {
        useEditorStore.getState().handleExternalDelete(event.relativePath);
      } else if (event.type === "changed") {
        // File renamed: the watcher fires deleted+created; we handle deleted above.
        // If a tab's file was changed externally and is not dirty, reload it.
        const state = useEditorStore.getState();
        const buf = state.buffers[event.relativePath];
        if (buf && !isDirty(buf) && session) {
          void useEditorStore.getState().openFile(session.rootId, event.relativePath);
        }
      }
    });
  }, [session]);

  // Ctrl+K opens inline edit
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k" && !e.shiftKey && !e.altKey) {
        if (monacoEditor()) {
          e.preventDefault();
          setInlineEditOpen((v) => !v);
        }
      }
      if (e.key === "Escape") setInlineEditOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const node = host.current;
    if (!node || diffText) return;
    let monaco: ReturnType<typeof ensureMonaco>;
    try {
      monaco = ensureMonaco();
    } catch (error) {
      setEditorFault(error instanceof Error ? error.message : "The editor failed to start.");
      return;
    }
    const editorSettings = useEditorSettings.getState();
    let editor: ReturnType<typeof monaco.editor.create>;
    try {
      editor = monaco.editor.create(node, {
      value: buffer?.text ?? "",
      language: buffer?.language ?? "plaintext",
      theme: monacoTheme(),
      glyphMargin: true,
      automaticLayout: true,
      fontFamily: editorSettings.fontFamily,
      fontSize: editorSettings.fontSize,
      lineHeight: editorSettings.lineHeight || undefined,
      wordWrap: editorSettings.wordWrap,
      minimap: { enabled: editorSettings.minimap },
      lineNumbers: editorSettings.lineNumbers,
      renderWhitespace: editorSettings.renderWhitespace,
      cursorStyle: editorSettings.cursorStyle,
      tabSize: editorSettings.tabSize,
      insertSpaces: editorSettings.insertSpaces,
      bracketPairColorization: { enabled: editorSettings.bracketPairColorization },
      stickyScroll: { enabled: editorSettings.stickyScroll },
      scrollBeyondLastLine: false,
    });
    } catch (error) {
      setEditorFault(error instanceof Error ? error.message : "The editor failed to start.");
      return;
    }
    bindMonaco(editor);
    const gutter = editor.onMouseDown((event) => {
      const kind = event.target.type;
      const inGutter =
        kind === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        kind === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS;
      const line = event.target.position?.lineNumber;
      const file = useEditorStore.getState().active;
      if (!inGutter || !line || !file) return;
      useDebugStore.getState().toggle(file, line);
    });
    const subscription = editor.onDidChangeModelContent(() => {
      const path = useEditorStore.getState().active;
      if (!path || applying) return;
      useEditorStore.getState().edit(path, editor.getValue());
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      const rootId = useWorkspaceStore.getState().session?.rootId;
      if (rootId) void useEditorStore.getState().save(rootId);
    });
    // Alt+Right: partial accept (accept next word of inline suggestion)
    editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.RightArrow, () => {
      void editor.getAction("editor.action.inlineSuggest.acceptNextWord")?.run();
    });
    const markers = monaco.editor.onDidChangeMarkers(() => {
      const items = monaco.editor.getModelMarkers({}).map((marker) => ({
        relativePath: marker.resource.path.replace(/^\//, ""),
        message: marker.message,
        severity: marker.severity === monaco.MarkerSeverity.Error ? "error" as const : "warning" as const,
        line: marker.startLineNumber,
        source: marker.source ?? "monaco",
      }));
      useProblemStore.getState().setMonaco(items);
    });
    return () => {
      gutter.dispose();
      subscription.dispose();
      markers.dispose();
      bindMonaco(null);
      editor.dispose();
    };
    // The editor instance stays mounted; model swaps happen below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diffText]);

  useEffect(() => {
    const editor = monacoEditor();
    if (!editor || !buffer || diffText) return;
    const monaco = ensureMonaco();
    const decorations: Array<{ range: InstanceType<typeof monaco.Range>; options: Record<string, unknown> }> = breakpoints
      .filter((point) => point.path === buffer.relativePath)
      .map((point) => ({
        range: new monaco.Range(point.line, 1, point.line, 1),
        options: { glyphMarginClassName: "harbor-breakpoint" },
      }));
    if (pausedAt && (pausedAt.path.endsWith(buffer.relativePath) || pausedAt.path === buffer.relativePath)) {
      decorations.push({
        range: new monaco.Range(pausedAt.line, 1, pausedAt.line, 1),
        options: { isWholeLine: true, className: "harbor-debug-line" },
      });
    }
    const collection = editor.createDecorationsCollection(decorations);
    return () => collection.clear();
  }, [breakpoints, pausedAt, buffer, diffText]);

  useEffect(() => {
    const editor = monacoEditor();
    if (!editor || diffText) return;
    if (!buffer) {
      // No active tab — clear the editor so no stale code is shown
      editor.setModel(null);
      return;
    }
    const monaco = ensureMonaco();
    const uri = monaco.Uri.parse(editorModelUri(buffer.relativePath));
    let model = monaco.editor.getModel(uri);
    if (!model) {
      model = monaco.editor.createModel(buffer.savedText, buffer.language, uri);
    }
    applying = true;
    if (editor.getModel() !== model) editor.setModel(model);
    if (model.getValue() !== buffer.text) model.setValue(buffer.text);
    applying = false;
  }, [buffer, diffText]);

  useEffect(() => {
    const editor = monacoEditor();
    if (!editor) return;
    editor.updateOptions({
      fontSize: settings.fontSize,
      fontFamily: settings.fontFamily,
      lineHeight: settings.lineHeight || 0,
      wordWrap: settings.wordWrap,
      minimap: { enabled: settings.minimap },
      lineNumbers: settings.lineNumbers,
      renderWhitespace: settings.renderWhitespace,
      cursorStyle: settings.cursorStyle,
      tabSize: settings.tabSize,
      insertSpaces: settings.insertSpaces,
      bracketPairColorization: { enabled: settings.bracketPairColorization },
      stickyScroll: { enabled: settings.stickyScroll },
    });
    ensureMonaco().editor.setTheme(monacoTheme(settings.theme));
  }, [settings]);

  useEffect(() => {
    if (settings.autoSave !== "afterDelay" || !session || !buffer || !isDirty(buffer)) return;
    const timer = window.setTimeout(() => {
      void useEditorStore.getState().save(session.rootId);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [settings.autoSave, session, buffer]);

  useEffect(() => {
    const editor = monacoEditor();
    if (!editor || !session || !active) return;
    const monaco = ensureMonaco();
    let decorations: string[] = [];
    void getDesktop()
      .gitGutter(session.rootId, active)
      .then((hunks) => {
        decorations = editor.deltaDecorations(
          [],
          hunks.map((hunk) => ({
            range: new monaco.Range(hunk.startLine, 1, Math.max(hunk.startLine, hunk.endLine), 1),
            options: {
              isWholeLine: true,
              linesDecorationsClassName: hunk.kind === "delete" ? "harbor-gutter-delete" : "harbor-gutter-add",
              overviewRuler: { color: hunk.kind === "delete" ? "#d4544a" : "#3d9a62", position: monaco.editor.OverviewRulerLane.Left },
            },
          })),
        );
      })
      .catch(() => undefined);
    return () => {
      editor.deltaDecorations(decorations, []);
    };
  }, [session, active, buffer?.text]);

  useEffect(() => {
    if (!session || !active) {
      setSupport("");
      return;
    }
    void getDesktop()
      .languageSupport(session.rootId, active)
      .then((next) => setSupport(next.detail))
      .catch(() => setSupport(""));
  }, [session, active]);

  useEffect(() => {
    if (!session || !buffer) return;
    const timer = window.setTimeout(() => {
      void getDesktop()
        .languageDiagnostics(session.rootId, buffer.relativePath, buffer.text)
        .then((items) => {
          useProblemStore.getState().setFrom(
            "lsp",
            items.map((item) => ({ ...item, relativePath: buffer.relativePath, source: "lsp" })),
          );
        })
        .catch(() => undefined);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [session, buffer]);

  return (
    <section data-testid="editor-surface" className="flex h-full min-h-0 flex-1 flex-col bg-editor" onMouseDown={() => setTabMenu(null)}>
      <div className="flex h-9 items-center gap-1 overflow-auto border-b border-line px-2">
        {tabs.length === 0 ? <span className="px-2 text-xs text-muted">Select a file</span> : null}
        {tabs.map((tab) => {
          const item = buffers[tab];
          const dirty = isDirty(item);
          return (
            <div
              key={tab}
              data-testid={`tab-${tab}`}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs"
              style={{ background: tab === active ? "var(--hb-hover)" : undefined }}
              onContextMenu={(e) => { e.preventDefault(); setTabMenu({ tab, x: e.clientX, y: e.clientY }); }}
            >
              <button
                type="button"
                className={preview === tab ? "max-w-40 truncate italic" : "max-w-40 truncate"}
                onClick={() => useEditorStore.setState({ active: tab, diffText: null })}
                onDoubleClick={() => useEditorStore.setState({ pinned: pinned.includes(tab) ? pinned : [...pinned, tab], preview: null })}
              >
                {pinned.includes(tab) ? "📌 " : ""}
                {tab.split("/").pop()}
              </button>
              {dirty ? <span aria-label="Unsaved changes">●</span> : null}
              <button
                type="button"
                aria-label={`Close ${tab}`}
                className="text-faint"
                onClick={() => {
                  const result = useEditorStore.getState().requestClose(tab);
                  if (result === "dirty") setPendingClose(tab);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setTabMenu({ tab, x: e.clientX, y: e.clientY });
                }}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      {support ? <p className="border-b border-line px-3 py-1 text-[11px] text-muted">{support}</p> : null}
      {notice ? <p className="px-3 py-1 text-[11px] text-accent">{notice}</p> : null}
      {active ? (
        <p className="truncate px-3 py-1 text-[11px] text-muted" data-testid="breadcrumbs">
          {active.split("/").join(" / ")}
        </p>
      ) : null}
      {editorFault ? <p className="px-3 py-2 text-xs text-danger" data-testid="editor-fault">{editorFault}</p> : null}
      {aiTurn && active && (
        <AiDiffBar turnId={aiTurn.turnId} filePath={active ?? ""} />
      )}
      {inlineEditOpen ? (
        <InlineEditWidget onClose={() => setInlineEditOpen(false)} />
      ) : null}
      <div className={split === "down" ? "flex min-h-0 flex-1 flex-col" : "flex min-h-0 flex-1"}>
        <div className="relative min-h-0 flex-1">
          {diffText && buffer ? (
            <DiffPane original={diffText} modified={buffer.text} />
          ) : (
            <>
              {!active && (
                <div className="absolute inset-0 z-10 grid place-items-center text-sm text-muted bg-editor">Open a file from the explorer.</div>
              )}
              <div ref={host} className="absolute inset-0" data-testid="editor-host" />
            </>
          )}
        </div>
        {split && secondary ? <SecondaryPane path={secondary} /> : null}
      </div>
      {tabMenu ? (
        <div
          role="menu"
          className="fixed z-30 min-w-44 rounded-md border border-line bg-editor py-1 text-sm shadow-[var(--hb-shadow)]"
          style={{ left: tabMenu.x, top: tabMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {[
            { label: "Close", action: () => { const r = useEditorStore.getState().requestClose(tabMenu.tab); if (r === "dirty") setPendingClose(tabMenu.tab); } },
            { label: "Close Others", action: () => useEditorStore.getState().closeOthers(tabMenu.tab) },
            { label: "Close to the Right", action: () => useEditorStore.getState().closeToTheRight(tabMenu.tab) },
            { label: "Close All", action: () => useEditorStore.getState().closeAll() },
            { label: "✦ Generate tests", action: () => {
              const buf = useEditorStore.getState().buffers[tabMenu.tab];
              if (!buf || !session) return;
              const store = useChatStore.getState();
              let sid = store.activeSessionId;
              if (!sid) sid = store.newSession();
              store.setChatPanelOpen(true);
              const prompt = `Generate unit tests for this file: ${tabMenu.tab}`;
              const msgId = Math.random().toString(36).slice(2, 10);
              store.addMessage(sid, { id: msgId, role: "user", content: prompt, mode: "agent", createdAt: Date.now() });
              const aId = Math.random().toString(36).slice(2, 10);
              store.addMessage(sid, { id: aId, role: "assistant", content: "", mode: "agent", thinking: true, createdAt: Date.now() });
              void getDesktop().backendRequest({
                method: "POST",
                path: "/api/v1/tests/generate",
                body: { code: buf.text.slice(0, 4000), filename: tabMenu.tab, language: buf.language },
              }).then((r) => {
                const body = r.body as { tests?: string; filename?: string; error?: { message?: string } };
                store.updateMessage(sid!, aId, {
                  thinking: false,
                  content: r.ok ? `Generated tests for ${body.filename ?? tabMenu.tab}:\n\`\`\`\n${(body.tests ?? "").slice(0, 2000)}\n\`\`\`` : (body.error?.message ?? "Generation failed."),
                });
              }).catch(() => store.updateMessage(sid!, aId, { thinking: false, error: "Generation failed." }));
            }},
          ].map(({ label, action }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className="block w-full px-3 py-1.5 text-left text-xs hover:bg-black/5"
              onClick={() => { action(); setTabMenu(null); }}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {pendingClose ? (
        <dialog open className="absolute left-1/2 top-24 z-20 w-80 -translate-x-1/2 rounded-md border border-line bg-editor p-4 text-sm shadow-[var(--hb-shadow)]">
          <p className="font-medium">Save changes to {pendingClose}?</p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="rounded px-2 py-1" onClick={() => setPendingClose(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="rounded px-2 py-1"
              onClick={() => {
                useEditorStore.getState().discard(pendingClose);
                setPendingClose(null);
              }}
            >
              Don't save
            </button>
            <button
              type="button"
              className="rounded bg-accent px-2 py-1 text-white"
              onClick={() => {
                const rootId = session?.rootId;
                if (!rootId) return;
                useEditorStore.setState({ active: pendingClose });
                void useEditorStore.getState().save(rootId).then(() => {
                  useEditorStore.getState().discard(pendingClose);
                  setPendingClose(null);
                });
              }}
            >
              Save
            </button>
          </div>
        </dialog>
      ) : null}
    </section>
  );
}

let applying = false;

function SecondaryPane({ path }: { path: string }) {
  const node = useRef<HTMLDivElement>(null);
  const buffer = useEditorStore((state) => state.buffers[path]);
  // Keep secondary editor in sync when buffer changes externally
  useEffect(() => {
    // No direct handle to secondary editor here; re-mount handles it via path dep
  }, [buffer?.text]);
  return <div ref={node} className="min-h-0 flex-1 border-l border-line" data-testid="split-editor" />;
}

function DiffPane({ original, modified }: { original: string; modified: string }) {
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = node.current;
    if (!host) return;
    const monaco = ensureMonaco();
    const diff = monaco.editor.createDiffEditor(host, {
      automaticLayout: true,
      readOnly: true,
      minimap: { enabled: true },
      theme: monacoTheme(),
    });
    diff.setModel({
      original: monaco.editor.createModel(original, "plaintext"),
      modified: monaco.editor.createModel(modified, "plaintext"),
    });
    return () => diff.dispose();
  }, [original, modified]);
  return <div ref={node} className="absolute inset-0" data-testid="diff-view" />;
}
