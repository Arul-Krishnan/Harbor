import type { HarborApi } from "@harbor/contracts";

declare global {
  interface Window {
    harbor?: HarborApi;
  }
}

export function desktopAvailable(): boolean {
  return typeof window !== "undefined" && Boolean(window.harbor);
}

export function getDesktop(): HarborApi {
  if (!window.harbor) {
    throw new Error("Harbor is only available inside the desktop window.");
  }
  return window.harbor;
}
