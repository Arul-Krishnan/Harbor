import { create } from "zustand";
import { desktopAvailable, getDesktop } from "../desktop/bridge";

export type Activity = "explorer" | "search" | "source" | "agents" | "models" | "index" | "debug" | "settings" | "notepads" | "ai-providers" | "bots" | "mcp" | "memory";
export type PanelTab = "output" | "problems" | "terminal" | "chat";
export type ThemeName = "dark" | "light" | "hc-dark" | "hc-light";

interface UiState {
  theme: ThemeName;
  sidebarVisible: boolean;
  sidebarWidth: number;
  panelVisible: boolean;
  panelHeight: number;
  activeActivity: Activity;
  activePanel: PanelTab;
  paletteOpen: boolean;
  aboutOpen: boolean;
  activityBarVisible: boolean;
  zenMode: boolean;
  quickMode: "files" | "line" | "symbol" | null;
  setTheme: (theme: ThemeName) => void;
  toggleTheme: () => void;
  setSidebarVisible: (visible: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setPanelVisible: (visible: boolean) => void;
  setPanelHeight: (height: number) => void;
  setActivity: (activity: Activity) => void;
  setPanel: (panel: PanelTab) => void;
  setPaletteOpen: (open: boolean) => void;
  setAboutOpen: (open: boolean) => void;
  setActivityBarVisible: (visible: boolean) => void;
  setZenMode: (enabled: boolean) => void;
  setQuickMode: (mode: "files" | "line" | "symbol" | null) => void;
}

interface PersistedUi {
  theme: ThemeName;
  sidebarVisible: boolean;
  sidebarWidth: number;
  panelVisible: boolean;
  panelHeight: number;
  activeActivity: Activity;
  activePanel: PanelTab;
}

const STORAGE_KEY = "harbor-ui";

const defaults: PersistedUi = {
  theme: "dark",
  sidebarVisible: true,
  sidebarWidth: 288,
  panelVisible: true,
  panelHeight: 196,
  activeActivity: "explorer",
  activePanel: "output",
};

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function loadPersisted(): PersistedUi {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedUi>;
    return {
      theme:
        parsed.theme === "light" || parsed.theme === "hc-dark" || parsed.theme === "hc-light" || parsed.theme === "dark"
          ? parsed.theme
          : "dark",
      sidebarVisible: parsed.sidebarVisible ?? defaults.sidebarVisible,
      sidebarWidth: clamp(parsed.sidebarWidth, 220, 520, defaults.sidebarWidth),
      panelVisible: parsed.panelVisible ?? defaults.panelVisible,
      panelHeight: clamp(parsed.panelHeight, 120, 460, defaults.panelHeight),
      activeActivity:
        parsed.activeActivity === "search" ||
        parsed.activeActivity === "settings" ||
        parsed.activeActivity === "source" ||
        parsed.activeActivity === "agents" ||
        parsed.activeActivity === "models" ||
        parsed.activeActivity === "notepads" ||
        parsed.activeActivity === "index" ||
        parsed.activeActivity === "debug" ||
        parsed.activeActivity === "bots" ||
        parsed.activeActivity === "ai-providers" ||
        parsed.activeActivity === "mcp" ||
        parsed.activeActivity === "memory"
          ? parsed.activeActivity
          : "explorer",
      activePanel:
        parsed.activePanel === "problems" || parsed.activePanel === "terminal" || parsed.activePanel === "chat"
          ? parsed.activePanel
          : "output",
    };
  } catch {
    return defaults;
  }
}

function persist(state: UiState): void {
  const stored: PersistedUi = {
    theme: state.theme,
    sidebarVisible: state.sidebarVisible,
    sidebarWidth: state.sidebarWidth,
    panelVisible: state.panelVisible,
    panelHeight: state.panelHeight,
    activeActivity: state.activeActivity,
    activePanel: state.activePanel,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  document.documentElement.dataset.theme = stored.theme;
  if (desktopAvailable()) {
    void getDesktop().setUiPreference({ theme: stored.theme });
  }
}

const initial = loadPersisted();

export const useUiStore = create<UiState>((set, get) => ({
  ...initial,
  paletteOpen: false,
  aboutOpen: false,
  activityBarVisible: true,
  zenMode: false,
  quickMode: null,
  setTheme: (theme) => {
    set({ theme });
    persist(get());
  },
  toggleTheme: () => {
    set({ theme: get().theme === "dark" ? "light" : "dark" });
    persist(get());
  },
  setSidebarVisible: (sidebarVisible) => {
    set({ sidebarVisible });
    persist(get());
  },
  setSidebarWidth: (sidebarWidth) => {
    set({ sidebarWidth: clamp(sidebarWidth, 220, 520, get().sidebarWidth) });
    persist(get());
  },
  setPanelVisible: (panelVisible) => {
    set({ panelVisible });
    persist(get());
  },
  setPanelHeight: (panelHeight) => {
    set({ panelHeight: clamp(panelHeight, 120, 460, get().panelHeight) });
    persist(get());
  },
  setActivity: (activeActivity) => {
    set({ activeActivity, sidebarVisible: true });
    persist(get());
  },
  setPanel: (activePanel) => {
    set({ activePanel, panelVisible: true });
    persist(get());
  },
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setAboutOpen: (aboutOpen) => set({ aboutOpen }),
  setActivityBarVisible: (activityBarVisible) => set({ activityBarVisible }),
  setZenMode: (zenMode) =>
    set({
      zenMode,
      sidebarVisible: zenMode ? false : true,
      panelVisible: zenMode ? false : true,
      activityBarVisible: zenMode ? false : true,
    }),
  setQuickMode: (quickMode) => set({ quickMode }),
}));

export function applyTheme(): void {
  document.documentElement.dataset.theme = useUiStore.getState().theme;
}
