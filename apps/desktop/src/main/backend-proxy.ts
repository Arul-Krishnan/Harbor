import { readFileSync } from "node:fs";
import path from "node:path";
import type { BackendRequest, BackendResult, ConnectionStatus, ServerEvent } from "@harbor/contracts";
import { assertApiPath, assertLoopbackBackendUrl, toWebSocketUrl } from "../shared/backend-policy";

type Emit = (channel: string, payload: unknown) => void;

export class BackendProxy {
  private socket: WebSocket | null = null;
  private stopped = false;
  private retryMs = 500;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last: ConnectionStatus = { state: "connecting" };

  constructor(
    private readonly backendUrl: string,
    private readonly dataDir: string,
    private readonly allowRemote: boolean,
    private readonly emit: Emit,
  ) {
    assertLoopbackBackendUrl(backendUrl, allowRemote);
  }

  start(): void {
    void this.connect();
  }

  status(): ConnectionStatus {
    return this.last;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.socket?.close();
    this.socket = null;
  }

  async request(request: BackendRequest): Promise<BackendResult> {
    try {
      assertApiPath(request.path);
    } catch (error) {
      return unavailable(error);
    }
    const token = this.readToken();
    if (!token) {
      return {
        ok: false,
        status: 0,
        body: {
          error: {
            code: "backend_unavailable",
            message: "The local service is not ready yet.",
          },
        },
      };
    }
    try {
      const response = await fetch(new URL(request.path, this.backendUrl), {
        method: request.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(request.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: request.body !== undefined ? JSON.stringify(request.body) : undefined,
        signal: AbortSignal.timeout(1_800_000),
      });
      const text = await response.text();
      return { ok: response.ok, status: response.status, body: parseBody(text) };
    } catch (error) {
      return unavailable(error);
    }
  }

  private readToken(): string | null {
    try {
      const token = readFileSync(path.join(this.dataDir, "auth.token"), "utf8").trim();
      return token || null;
    } catch {
      return null;
    }
  }

  private async connect(): Promise<void> {
    if (this.stopped) {
      return;
    }
    this.emitStatus({ state: "connecting" });
    const token = this.readToken();
    if (!token) {
      this.emitStatus({ state: "disconnected", detail: "Waiting for the local service to start (no auth token yet)." });
      this.schedule();
      return;
    }
    let socket: WebSocket;
    try {
      socket = new WebSocket(toWebSocketUrl(this.backendUrl, this.allowRemote));
    } catch {
      this.emitStatus({ state: "disconnected", detail: "The local service URL was rejected." });
      this.schedule();
      return;
    }
    this.socket = socket;
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ type: "auth", token }));
    });
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") {
        return;
      }
      try {
        const parsed = JSON.parse(event.data) as ServerEvent;
        if (parsed.type === "hello") {
          this.retryMs = 500;
          this.emitStatus({ state: "connected" });
        }
        this.emit("backend:event", parsed);
      } catch {
        // Ignore a malformed frame.
      }
    });
    socket.addEventListener("close", () => {
      if (this.socket === socket) {
        this.socket = null;
      }
      if (!this.stopped) {
        this.emitStatus({ state: "disconnected", detail: "Reconnecting to the local service." });
        this.schedule();
      }
    });
  }

  private schedule(): void {
    if (this.stopped) {
      return;
    }
    const delay = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, 15_000);
    this.timer = setTimeout(() => {
      void this.connect();
    }, delay);
  }

  private emitStatus(status: ConnectionStatus): void {
    this.last = status;
    this.emit("backend:status", status);
  }
}

function parseBody(text: string): unknown {
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error: { code: "invalid_response", message: "The local service returned an unreadable response." } };
  }
}

function unavailable(error: unknown): BackendResult {
  const message = error instanceof Error ? error.message : "The local service is unreachable.";
  return {
    ok: false,
    status: 0,
    body: { error: { code: "backend_unavailable", message } },
  };
}
