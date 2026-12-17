import type { TextFile } from "@harbor/contracts";
import { create } from "zustand";
import { getDesktop } from "../desktop/bridge";

export interface EditorBuffer {
  relativePath: string;
  text: string;
  savedText: string;
  language: string;
}

interface EditorState {
  tabs: string[];
  active: string | null;
  buffers: Record<string, EditorBuffer>;
  diffText: string | null;
  notice: string | null;
  split: "right" | "down" | null;
  secondary: string | null;
  pinned: string[];
  preview: string | null;
  openFile: (rootId: string, relativePath: string) => Promise<void>;
  remember: (file: TextFile) => void;
  edit: (relativePath: string, text: string) => void;
  save: (rootId: string) => Promise<void>;
  requestClose: (relativePath: string) => "dirty" | "closed";
  discard: (relativePath: string) => void;
  closeAll: () => void;
  closeOthers: (keep: string) => void;
  closeToTheRight: (relativePath: string) => void;
  handleExternalDelete: (relativePath: string) => void;
  handleExternalRename: (from: string, to: string, newText: string, language: string) => void;
  setDiff: (text: string | null) => void;
  setNotice: (notice: string | null) => void;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  tabs: [],
  active: null,
  buffers: {},
  diffText: null,
  notice: null,
  split: null,
  secondary: null,
  pinned: [],
  preview: null,
  openFile: async (rootId, relativePath) => {
    try {
      const file = await getDesktop().readFile(rootId, relativePath);
      get().remember(file);
    } catch (error) {
      set({ notice: error instanceof Error ? error.message : "The file could not be opened." });
    }
  },
  remember: (file) => {
    set((state) => {
      const buffers = { ...state.buffers };
      let tabs = state.tabs;
      if (!tabs.includes(file.relativePath)) {
        const preview = state.preview;
        const previous = preview ? buffers[preview] : undefined;
        const previewDirty = Boolean(previous && previous.text !== previous.savedText);
        if (preview && preview !== file.relativePath && !state.pinned.includes(preview) && !previewDirty) {
          tabs = tabs.map((tab) => (tab === preview ? file.relativePath : tab));
          delete buffers[preview];
        } else {
          tabs = [...tabs, file.relativePath];
        }
      }
      buffers[file.relativePath] = {
        relativePath: file.relativePath,
        text: file.text,
        savedText: file.text,
        language: file.language,
      };
      return {
        tabs,
        buffers,
        active: file.relativePath,
        diffText: null,
        notice: null,
        preview: state.pinned.includes(file.relativePath) ? null : file.relativePath,
      };
    });
  },
  edit: (relativePath, text) => {
    const buffer = get().buffers[relativePath];
    if (!buffer || buffer.text === text) return;
    set({
      buffers: { ...get().buffers, [relativePath]: { ...buffer, text } },
    });
  },
  save: async (rootId) => {
    const active = get().active;
    if (!active) return;
    const buffer = get().buffers[active];
    if (!buffer) return;
    let text = buffer.text;
    try {
      const settings = (await import("./editor-settings-store")).useEditorSettings.getState();
      if (settings.formatOnSave) {
        const formatted = await getDesktop().formatFile(rootId, active, text);
        if ("text" in formatted && typeof formatted.text === "string") text = formatted.text;
      }
      const saved = await getDesktop().writeFile(rootId, active, text);
    set({
      buffers: {
        ...get().buffers,
        [active]: { ...buffer, text: saved.text, savedText: saved.text },
      },
      notice: `Saved ${active}`,
    });
    } catch (error) {
      set({ notice: error instanceof Error ? error.message : "The file could not be saved." });
    }
  },
  requestClose: (relativePath) => {
    const buffer = get().buffers[relativePath];
    if (buffer && buffer.text !== buffer.savedText) return "dirty";
    get().discard(relativePath);
    return "closed";
  },
  discard: (relativePath) => {
    const state = get();
    const idx = state.tabs.indexOf(relativePath);
    const tabs = state.tabs.filter((tab) => tab !== relativePath);
    const buffers = { ...state.buffers };
    delete buffers[relativePath];
    // Pick right neighbour, then left, then null
    let nextActive = state.active;
    if (state.active === relativePath) {
      nextActive = tabs[idx] ?? tabs[idx - 1] ?? null;
    }
    set({
      tabs,
      buffers,
      active: nextActive,
      diffText: null,
      pinned: state.pinned.filter((item) => item !== relativePath),
      preview: state.preview === relativePath ? null : state.preview,
    });
    // Dispose Monaco model unless another pane uses it
    disposeMonacoModel(relativePath, nextActive);
  },
  closeAll: () => {
    const state = get();
    for (const tab of state.tabs) {
      disposeMonacoModel(tab, null);
    }
    set({ tabs: [], buffers: {}, active: null, diffText: null, pinned: [], preview: null });
  },
  closeOthers: (keep: string) => {
    const state = get();
    for (const tab of state.tabs) {
      if (tab !== keep) disposeMonacoModel(tab, keep);
    }
    const buffer = state.buffers[keep];
    set({
      tabs: state.tabs.filter((t) => t === keep),
      buffers: buffer ? { [keep]: buffer } : {},
      active: keep,
      diffText: null,
      pinned: state.pinned.filter((p) => p === keep),
      preview: state.preview === keep ? keep : null,
    });
  },
  closeToTheRight: (relativePath: string) => {
    const state = get();
    const idx = state.tabs.indexOf(relativePath);
    const toClose = state.tabs.slice(idx + 1);
    for (const tab of toClose) disposeMonacoModel(tab, state.active);
    const tabs = state.tabs.slice(0, idx + 1);
    const buffers = { ...state.buffers };
    for (const tab of toClose) delete buffers[tab];
    const nextActive = tabs.includes(state.active ?? "") ? state.active : (tabs[tabs.length - 1] ?? null);
    set({
      tabs,
      buffers,
      active: nextActive,
      diffText: null,
      pinned: state.pinned.filter((p) => tabs.includes(p)),
      preview: state.preview && tabs.includes(state.preview) ? state.preview : null,
    });
  },
  handleExternalDelete: (relativePath: string) => {
    const state = get();
    if (!state.tabs.includes(relativePath)) return;
    disposeMonacoModel(relativePath, null);
    const idx = state.tabs.indexOf(relativePath);
    const tabs = state.tabs.filter((t) => t !== relativePath);
    const buffers = { ...state.buffers };
    delete buffers[relativePath];
    const nextActive = state.active === relativePath ? (tabs[idx] ?? tabs[idx - 1] ?? null) : state.active;
    set({
      tabs,
      buffers,
      active: nextActive,
      diffText: null,
      pinned: state.pinned.filter((p) => p !== relativePath),
      preview: state.preview === relativePath ? null : state.preview,
    });
  },
  handleExternalRename: (from: string, to: string, newText: string, language: string) => {
    const state = get();
    if (!state.tabs.includes(from)) return;
    disposeMonacoModel(from, to);
    const tabs = state.tabs.map((t) => (t === from ? to : t));
    const buffers = { ...state.buffers };
    const old = buffers[from];
    delete buffers[from];
    if (old) buffers[to] = { ...old, relativePath: to, text: newText, savedText: newText, language };
    set({
      tabs,
      buffers,
      active: state.active === from ? to : state.active,
      pinned: state.pinned.map((p) => (p === from ? to : p)),
      preview: state.preview === from ? to : state.preview,
    });
  },
  setDiff: (diffText) => set({ diffText }),
  setNotice: (notice) => set({ notice }),
}));

export function isDirty(buffer: EditorBuffer | undefined): boolean {
  return Boolean(buffer && buffer.text !== buffer.savedText);
}

/**
 * Dispose the Monaco model for a closed file, unless the secondary pane still uses it.
 * Uses a lazy import to avoid circular deps; safe to call before Monaco is loaded.
 */
function disposeMonacoModel(relativePath: string, keepActive: string | null): void {
  // Access monaco via the global that monaco-editor sets on the window object.
  // This avoids a hard import cycle and is safe in unit tests (window.monaco is undefined).
  const w = typeof window !== "undefined" ? (window as unknown as Record<string, unknown>) : {};
  const monacoGlobal = w["monaco"] as ({
    Uri: { parse: (s: string) => unknown };
    editor: {
      getModel: (uri: unknown) => { dispose: () => void } | null;
    };
  }) | undefined;
  if (!monacoGlobal) return;
  try {
    // Build the URI the same way monaco-workers.ts does
    const encoded = relativePath.split("/").map((seg) => encodeURIComponent(seg)).join("/");
    const uri = monacoGlobal.Uri.parse(`inmemory://harbor/${encoded}`);
    const model = monacoGlobal.editor.getModel(uri);
    const secondary = useEditorStore.getState().secondary;
    if (model && relativePath !== keepActive && relativePath !== secondary) {
      model.dispose();
    }
  } catch {
    // Safe to ignore
  }
}
