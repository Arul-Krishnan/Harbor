import { useEffect } from "react";
import { refreshBackendInfo } from "../../api/client";
import { desktopAvailable, getDesktop } from "../../desktop/bridge";
import { useConnectionStore } from "../../store/connection-store";
import { useWorkspaceStore } from "../../store/workspace-store";

export function useLocalService(): void {
  useEffect(() => {
    if (!desktopAvailable()) {
      useConnectionStore.getState().setStatus({
        state: "disconnected",
        detail: "Desktop bridge unavailable",
      });
      return;
    }
    const desktop = getDesktop();
    let active = true;
    void desktop.getBackendStatus().then((status) => {
      if (!active) return;
      const previous = useConnectionStore.getState().status.state;
      useConnectionStore.getState().setStatus(status);
      if (status.state === "connected" && previous !== "connected") {
        useConnectionStore.getState().push("info", "Local service connected.");
        void refreshBackendInfo();
      }
    });
    const offStatus = desktop.onBackendStatus((status) => {
      const previous = useConnectionStore.getState().status.state;
      useConnectionStore.getState().setStatus(status);
      if (status.state === "connected" && previous !== "connected") {
        useConnectionStore.getState().push("info", "Local service connected.");
        void refreshBackendInfo();
      }
      if (status.state === "disconnected" && previous === "connected") {
        useConnectionStore.getState().push("error", status.detail ?? "Local service disconnected.");
      }
    });
    const offEvents = desktop.onBackendEvent((event) => {
      if (event.type === "project.upserted") {
        useConnectionStore.getState().bumpProjects();
        useConnectionStore.getState().push("info", `Remembered ${event.payload.name}.`);
      } else if (event.type === "project.removed") {
        useConnectionStore.getState().bumpProjects();
        useConnectionStore.getState().push("info", "Removed a recent project.");
      } else if (event.type === "error") {
        useConnectionStore.getState().push("error", event.payload.message);
      }
    });
    const offFs = desktop.onFsEvent((event) => {
      useWorkspaceStore.getState().handleFs(event);
      if (event.type === "error" && event.message) {
        useConnectionStore.getState().push("error", event.message);
      }
    });
    return () => {
      active = false;
      offStatus();
      offEvents();
      offFs();
    };
  }, []);
}
