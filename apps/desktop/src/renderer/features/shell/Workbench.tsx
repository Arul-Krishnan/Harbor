import { Outlet } from "react-router-dom";
import { Banner } from "../../components/Banner";
import { HarborMark } from "../../components/icons";
import { Explorer } from "../explorer/Explorer";
import { SearchView } from "../search/SearchView";
import { AgentsView } from "../agents/AgentsView";
import { BotsView } from "../bots/BotsView";
import { DebugView } from "../debug/DebugView";
import { IndexView } from "../index/IndexView";
import { SourceControlView } from "../source/SourceControlView";
import { SettingsView } from "../settings/SettingsView";
import { ModelsView } from "../models/ModelsView";
import { NotepadsView } from "../notepads/NotepadsView";
import { McpView } from "../mcp/McpView";
import { ProjectMemoryView } from "../agents/ProjectMemoryView";
import { ChatPanel } from "../chat/ChatPanel";
import { useConnectionStore } from "../../store/connection-store";
import { useUiStore } from "../../store/ui-store";
import { useWorkspaceStore } from "../../store/workspace-store";
import { useChatStore } from "../../store/chat-store";
import { ActivityBar } from "./ActivityBar";
import { Panel } from "./Panel";
import { StatusBar } from "./StatusBar";
import { useLocalService } from "./useLocalService";
import { ModelWizard } from "../models/ModelWizard";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { useEffect, useState } from "react";
import { desktopAvailable, getDesktop } from "../../desktop/bridge";

const CHAT_PANEL_WIDTH = 360;

export function Workbench() {
  useLocalService();
  const activity = useUiStore((state) => state.activeActivity);
  const sidebarVisible = useUiStore((state) => state.sidebarVisible);
  const sidebarWidth = useUiStore((state) => state.sidebarWidth);
  const panelVisible = useUiStore((state) => state.panelVisible);
  const setSidebarWidth = useUiStore((state) => state.setSidebarWidth);
  const setPanelHeight = useUiStore((state) => state.setPanelHeight);
  const aboutOpen = useUiStore((state) => state.aboutOpen);
  const setAboutOpen = useUiStore((state) => state.setAboutOpen);
  const notice = useWorkspaceStore((state) => state.notice);
  const connection = useConnectionStore((state) => state.status);
  const zenMode = useUiStore((state) => state.zenMode);
  const activityBarVisible = useUiStore((state) => state.activityBarVisible);
  const chatPanelOpen = useChatStore((state) => state.chatPanelOpen);
  const setChatPanelOpen = useChatStore((state) => state.setChatPanelOpen);
  const [wizardOpen, setWizardOpen] = useState(false);

  useEffect(() => {
    if (!getDesktop().wizardAutoOpen()) return;
    void getDesktop().readWizard().then((state) => {
      if (!state.completed) setWizardOpen(true);
    });
  }, []);

  return (
    <div className="relative flex h-full flex-col bg-canvas text-ink">
      {wizardOpen ? <ModelWizard onClose={() => setWizardOpen(false)} /> : null}
      <div className="flex min-h-0 flex-1">
        {zenMode || !activityBarVisible ? null : <ActivityBar />}
        {!zenMode && sidebarVisible ? (
          <>
            <aside className="flex min-h-0 shrink-0 flex-col border-r border-line bg-sidebar" style={{ width: sidebarWidth }}>
              <ErrorBoundary label="Sidebar" onReset={() => undefined}>
              {activity === "search" ? (
                <SearchView />
              ) : activity === "source" ? (
                <SourceControlView />
              ) : activity === "bots" ? (
                <BotsView />
              ) : activity === "agents" ? (
                <AgentsView />
              ) : activity === "index" ? (
                <IndexView />
              ) : activity === "debug" ? (
                <DebugView />
              ) : activity === "models" ? (
                <ModelsView />
              ) : activity === "notepads" ? (
                <NotepadsView />
              ) : activity === "mcp" ? (
                <McpView />
              ) : activity === "memory" ? (
                <ProjectMemoryView />
              ) : activity === "settings" ? (
                <SettingsOutline />
              ) : (
                <Explorer />
              )}
              </ErrorBoundary>
            </aside>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              className="w-1 shrink-0 cursor-col-resize hover:bg-accent/50"
              onPointerDown={(event) => startDrag(event, sidebarWidth, (width) => setSidebarWidth(width), 1)}
            />
          </>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
            <button
              type="button"
              className="hidden h-7 flex-1 items-center justify-center rounded-md border border-line text-sm text-muted hover:text-ink sm:flex"
              onClick={() => useUiStore.getState().setPaletteOpen(true)}
            >
              Search commands
            </button>
            {/* Chat toggle button */}
            <button
              type="button"
              aria-label="Toggle chat panel"
              aria-pressed={chatPanelOpen}
              title="Toggle AI Chat (Ctrl+Shift+L)"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded border border-line text-xs ${chatPanelOpen ? "bg-accent/20 text-accent" : "text-muted hover:text-ink"}`}
              onClick={() => setChatPanelOpen(!chatPanelOpen)}
            >
              ✦
            </button>
          </div>
          {connection.state === "disconnected" ? (
            <div className="px-3 pt-2">
              <ServiceOfflineBanner detail={connection.detail} />
            </div>
          ) : null}
          {notice ? (
            <div className="px-3 pt-2">
              <Banner tone={notice.tone}>{notice.message}</Banner>
            </div>
          ) : null}
          <div className="flex min-h-0 flex-1 flex-col">{activity === "settings" ? <SettingsView /> : <Outlet />}</div>
          {panelVisible ? (
            <>
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize panel"
                className="h-1 shrink-0 cursor-row-resize hover:bg-accent/50"
                onPointerDown={(event) =>
                  startDrag(event, useUiStore.getState().panelHeight, (height) => setPanelHeight(height), -1)
                }
              />
              <Panel />
            </>
          ) : null}
        </div>
        {/* Right-side chat panel */}
        {!zenMode && chatPanelOpen ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize chat panel"
              className="w-1 shrink-0 cursor-col-resize hover:bg-accent/50"
            />
            <aside
              aria-label="AI Chat"
              data-testid="chat-panel-aside"
              className="flex min-h-0 shrink-0 flex-col border-l border-line"
              style={{ width: CHAT_PANEL_WIDTH }}
            >
              <ErrorBoundary
                label="Chat panel"
                onReset={() => {
                  try { localStorage.removeItem("harbor-chat-sessions"); } catch { /* ignore */ }
                }}
              >
                <ChatPanel />
              </ErrorBoundary>
            </aside>
          </>
        ) : null}
      </div>
      <StatusBar />
      {aboutOpen ? <About onClose={() => setAboutOpen(false)} /> : null}
    </div>
  );
}

function SettingsOutline() {
  return (
    <div className="px-3 py-4 text-sm">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Settings</h2>
      <p className="mt-3 text-muted">Appearance, the local service, and what this build does.</p>
    </div>
  );
}

function ServiceOfflineBanner({ detail }: { detail?: string }) {
  const [restarting, setRestarting] = useState(false);

  // Classify the detail message into a user-friendly cause
  const cause = detail?.includes("No module named")
    ? "The backend Python dependencies are not installed. Run the setup script in resources/setup."
    : detail?.includes("ECONNREFUSED") || detail?.includes("fetch")
      ? "The local service is not running. Click ↺ Restart in the status bar."
      : detail?.includes("token")
        ? "Waiting for the local service to write its auth token."
        : detail ?? "The local service is not reachable.";

  async function restart(): Promise<void> {
    if (!desktopAvailable() || restarting) return;
    setRestarting(true);
    try {
      await getDesktop().restartBackend();
    } finally {
      setTimeout(() => setRestarting(false), 3000);
    }
  }

  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span>{cause}</span>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          className="rounded border border-line px-2 py-0.5 text-xs hover:border-accent hover:text-accent disabled:opacity-50"
          onClick={() => void restart()}
          disabled={restarting}
        >
          {restarting ? "Restarting…" : "↺ Restart"}
        </button>
        {desktopAvailable() ? (
          <button
            type="button"
            className="rounded border border-line px-2 py-0.5 text-xs hover:border-accent hover:text-accent"
            onClick={() => void getDesktop().openBackendLogs()}
          >
            View logs
          </button>
        ) : null}
      </div>
    </div>
  );
}

function About({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/45" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        className="w-[min(420px,calc(100vw-2rem))] rounded-xl border border-line bg-editor p-6 shadow-[var(--hb-shadow)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <HarborMark className="h-8 w-8 text-accent" />
        <h2 id="about-title" className="mt-4 text-xl font-semibold">
          Harbor
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Local-first software engineering IDE. This build includes the editor, Git, local model providers, and
          workflows that call only a local provider. Licensed under Apache-2.0. No cloud model is called.
        </p>
        <button type="button" className="mt-5 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

function startDrag(
  event: { clientX: number; clientY: number; preventDefault: () => void },
  origin: number,
  apply: (value: number) => void,
  direction: 1 | -1,
) {
  event.preventDefault();
  const start = direction === 1 ? event.clientX : event.clientY;
  const move = (next: globalThis.PointerEvent) => {
    const point = direction === 1 ? next.clientX : next.clientY;
    apply(origin + direction * (point - start));
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}
