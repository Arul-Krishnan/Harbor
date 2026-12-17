import { create } from "zustand";
import type { EditorSettings } from "@harbor/contracts";
import { desktopAvailable, getDesktop } from "../desktop/bridge";
import { clampZoom, defaultEditorSettings, mergeEditorSettings } from "../../shared/editor-settings";
import { useUiStore } from "./ui-store";
import { useWorkspaceStore } from "./workspace-store";

interface EditorSettingsState extends EditorSettings {
  scope: "user" | "workspace";
  setScope: (scope: "user" | "workspace") => void;
  hydrate: () => Promise<void>;
  update: (patch: Partial<EditorSettings>) => Promise<void>;
  setZoom: (factor: number) => Promise<void>;
}

export const useEditorSettings = create<EditorSettingsState>((set, get) => ({
  ...defaultEditorSettings,
  scope: "user",
  setScope: (scope) => set({ scope }),
  hydrate: async () => {
    if (!desktopAvailable()) return;
    const user = mergeEditorSettings(await getDesktop().readUserSettings());
    const rootId = useWorkspaceStore.getState().session?.rootId;
    const workspace = rootId ? await getDesktop().readWorkspaceSettings(rootId) : null;
    const settings = workspace ? { ...mergeEditorSettings(workspace), zoomFactor: user.zoomFactor } : user;
    set(settings);
    useUiStore.getState().setTheme(settings.theme);
    await getDesktop().setWindowZoom(user.zoomFactor);
  },
  update: async (patch) => {
    const next = mergeEditorSettings({ ...get(), ...patch });
    set(next);
    useUiStore.getState().setTheme(next.theme);
    if (!desktopAvailable()) return;
    const rootId = useWorkspaceStore.getState().session?.rootId;
    if (get().scope === "workspace" && rootId) await getDesktop().writeWorkspaceSettings(rootId, next);
    else await getDesktop().writeUserSettings(next);
  },
  setZoom: async (factor) => {
    const zoomFactor = clampZoom(factor);
    set({ zoomFactor });
    if (desktopAvailable()) {
      await getDesktop().setWindowZoom(zoomFactor);
      await getDesktop().writeUserSettings(mergeEditorSettings({ ...get(), zoomFactor }));
    }
  },
}));
