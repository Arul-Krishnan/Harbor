const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export function assertLoopbackBackendUrl(raw: string, allowRemote = false): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("The local service URL is not valid.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("The local service URL must use http or https.");
  }
  if (!allowRemote && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error("The local service must stay on this computer.");
  }
  return url;
}

export function assertApiPath(apiPath: string): void {
  if (
    !apiPath.startsWith("/api/v1/") ||
    apiPath.includes("..") ||
    apiPath.includes("\\") ||
    apiPath.includes("?") ||
    apiPath.includes("#")
  ) {
    throw new Error("That service request is not allowed.");
  }
}

export function resolveBackendUrl(env: { HARBOR_BACKEND_URL?: string; HARBOR_PORT?: string }): string {
  if (env.HARBOR_BACKEND_URL) {
    return env.HARBOR_BACKEND_URL;
  }
  const port = env.HARBOR_PORT && /^\d+$/.test(env.HARBOR_PORT) ? env.HARBOR_PORT : "8765";
  return `http://127.0.0.1:${port}`;
}

export function toWebSocketUrl(httpUrl: string, allowRemote = false): string {
  const url = assertLoopbackBackendUrl(httpUrl, allowRemote);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/api/v1/events";
  url.search = "";
  url.hash = "";
  return url.toString();
}
