import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";

export interface DebugBreakpoint {
  path: string;
  line: number;
}

export interface DebugLaunch {
  root: string;
  type: "python" | "node";
  program: string;
  breakpoints: DebugBreakpoint[];
  python?: string;
  node?: string;
}

export interface DebugSnapshot {
  status: "stopped" | "running" | "exited" | "error";
  message: string;
  stack: Array<{ id: number; name: string; path: string; line: number }>;
  variables: Array<{ name: string; value: string }>;
  watch: Array<{ expression: string; result: string }>;
  console: string[];
  current?: { path: string; line: number };
}

interface DapMessage {
  type?: string;
  command?: string;
  event?: string;
  request_seq?: number;
  success?: boolean;
  message?: string;
  body?: Record<string, unknown>;
}

export function toggleBreakpoint(items: DebugBreakpoint[], item: DebugBreakpoint): DebugBreakpoint[] {
  const exists = items.some((row) => row.path === item.path && row.line === item.line);
  if (exists) {
    return items.filter((row) => !(row.path === item.path && row.line === item.line));
  }
  return [...items, item];
}

export class DebugSession {
  private child: ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private webSocket: WebSocket | null = null;
  private inbox: DapMessage[] = [];
  private listeners: Array<{
    match: (message: DapMessage) => boolean;
    resolve: (message: DapMessage) => void;
    timer: NodeJS.Timeout;
  }> = [];
  private buffer = Buffer.alloc(0);
  private seq = 1;
  private cdpId = 1;
  private cdpWaiters = new Map<number, (message: Record<string, unknown>) => void>();
  private cdpEvents: Array<Record<string, unknown>> = [];
  private watches: string[] = [];
  private console: string[] = [];
  private kind: "python" | "node" = "python";
  private stopped = false;

  async start(launch: DebugLaunch): Promise<DebugSnapshot> {
    this.stop();
    this.kind = launch.type;
    this.console = [];
    const program = path.resolve(launch.root, launch.program);
    if (launch.type === "python") {
      await this.startPython(launch, program);
    } else {
      await this.startNode(launch, program);
    }
    return this.inspect();
  }

  async action(name: "continue" | "next" | "stepIn" | "stepOut"): Promise<DebugSnapshot> {
    const command = name === "next" ? "next" : name === "stepIn" ? "stepIn" : name === "stepOut" ? "stepOut" : "continue";
    if (this.kind === "python") {
      void this.request(command, { threadId: 1 });
      await this.waitForEvent("stopped", 15000).catch(() => this.waitForEvent("terminated", 15000));
    } else {
      const method =
        command === "next" ? "Debugger.stepOver" : command === "stepIn" ? "Debugger.stepInto" : command === "stepOut" ? "Debugger.stepOut" : "Debugger.resume";
      this.cdpEvents = this.cdpEvents.filter((event) => event.method !== "Debugger.paused");
      await this.cdp(method, {});
      await this.waitForCdp("Debugger.paused", 15000).catch(() => undefined);
    }
    return this.inspect();
  }

  async evaluate(expression: string): Promise<DebugSnapshot> {
    const result = await this.evalOne(expression);
    this.console.push(`> ${expression}`, result);
    return this.inspect();
  }

  setWatches(expressions: string[]): void {
    this.watches = expressions;
  }

  stop(): void {
    this.socket?.destroy();
    this.webSocket?.close();
    this.child?.kill();
    this.socket = null;
    this.webSocket = null;
    this.child = null;
    this.stopped = false;
  }

  private async startPython(launch: DebugLaunch, program: string): Promise<void> {
    const port = await freePort();
    const python = launch.python || process.env.HARBOR_PYTHON || "python3";
    this.child = spawn(
      python,
      ["-Xfrozen_modules=off", "-m", "debugpy", "--listen", `127.0.0.1:${port}`, "--wait-for-client", program],
      { cwd: launch.root },
    );
    this.capture(this.child);
    this.socket = await connectWhenReady(port);
    this.socket.on("data", (chunk: Buffer) => this.onData(chunk));
    await this.request("initialize", {
      clientID: "harbor",
      adapterID: "python",
      pathFormat: "path",
      linesStartAt1: true,
      columnsStartAt1: true,
    });
    const attached = this.request("attach", { justMyCode: true });
    void attached.catch(() => undefined);
    await this.waitForEvent("initialized", 10000);
    for (const group of groupBreakpoints(launch.breakpoints, launch.root)) {
      await this.request("setBreakpoints", {
        source: { path: group.path },
        breakpoints: group.lines.map((line) => ({ line })),
      });
    }
    await this.request("configurationDone", {});
    await this.waitForEvent("stopped", 15000);
    this.stopped = true;
  }

  private async startNode(launch: DebugLaunch, program: string): Promise<void> {
    const node = launch.node || process.env.HARBOR_NODE || "node";
    this.child = spawn(node, ["--inspect-brk=127.0.0.1:0", program], { cwd: launch.root });
    const url = await readInspectUrl(this.child);
    this.capture(this.child);
    this.webSocket = new WebSocket(url);
    await onceSocket(this.webSocket);
    this.webSocket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as Record<string, unknown>;
      if (typeof message.id === "number") {
        this.cdpWaiters.get(message.id)?.(message);
        this.cdpWaiters.delete(message.id);
        return;
      }
      this.cdpEvents.push(message);
    });
    await this.cdp("Debugger.enable", {});
    await this.cdp("Runtime.enable", {});
    for (const point of launch.breakpoints) {
      const absolute = path.resolve(launch.root, point.path);
      await this.cdp("Debugger.setBreakpointByUrl", {
        lineNumber: point.line - 1,
        url: pathToFileUrl(absolute),
      });
    }
    await this.cdp("Runtime.runIfWaitingForDebugger", {});
    await this.waitForCdp("Debugger.paused", 15000);
    this.cdpEvents = this.cdpEvents.filter((event) => event.method !== "Debugger.paused");
    await this.cdp("Debugger.resume", {});
    await this.waitForCdp("Debugger.paused", 15000);
    this.stopped = true;
  }

  private async inspect(): Promise<DebugSnapshot> {
    if (this.kind === "python" && this.stopped) {
      return this.inspectPython();
    }
    if (this.kind === "node" && this.stopped) {
      return this.inspectNode();
    }
    return this.blank(this.child ? "running" : "exited");
  }

  private async inspectPython(): Promise<DebugSnapshot> {
    const stackBody = await this.request("stackTrace", { threadId: 1 });
    const frames = arrayOf(stackBody.body?.stackFrames);
    const stack = frames.slice(0, 8).map((frame, index) => ({
      id: numberOf(frame.id, index),
      name: stringOf(frame.name, "frame"),
      path: stringOf(recordOf(frame.source).path, ""),
      line: numberOf(frame.line, 0),
    }));
    const top = frames[0];
    let variables: DebugSnapshot["variables"] = [];
    if (top) {
      const scopes = await this.request("scopes", { frameId: numberOf(top.id, 0) });
      const scope = arrayOf(scopes.body?.scopes)[0];
      if (scope) {
        const vars = await this.request("variables", { variablesReference: numberOf(scope.variablesReference, 0) });
        variables = arrayOf(vars.body?.variables).slice(0, 20).map((item) => ({
          name: stringOf(item.name, ""),
          value: stringOf(item.value, ""),
        }));
      }
    }
    const watch = [];
    for (const expression of this.watches) {
      watch.push({ expression, result: await this.evalOne(expression) });
    }
    const current = stack[0] ? { path: stack[0].path, line: stack[0].line } : undefined;
    return { status: "stopped", message: "paused", stack, variables, watch, console: [...this.console], current };
  }

  private async inspectNode(): Promise<DebugSnapshot> {
    const paused = [...this.cdpEvents].reverse().find((event) => event.method === "Debugger.paused");
    const params = recordOf(paused?.params);
    const frames = arrayOf(params.callFrames);
    const stack = frames.slice(0, 8).map((frame, index) => ({
      id: index,
      name: stringOf(frame.functionName, "(anonymous)"),
      path: stringOf(recordOf(frame.location).scriptId, stringOf(frame.url, "")),
      line: numberOf(recordOf(frame.location).lineNumber, 0) + 1,
    }));
    const top = frames[0];
    let variables: DebugSnapshot["variables"] = [];
    if (top) {
      const scopes = arrayOf(top.scopeChain);
      const local = scopes.find((scope) => scope.type === "local") ?? scopes[0];
      const objectId = stringOf(recordOf(local?.object).objectId, "");
      if (objectId) {
        const props = await this.cdp("Runtime.getProperties", { objectId, ownProperties: true });
        const list = arrayOf(recordOf(props.result).result);
        variables = list
          .filter((item) => item.name && !stringOf(item.name, "").startsWith("__"))
          .slice(0, 20)
          .map((item) => ({
            name: stringOf(item.name, ""),
            value: stringOf(recordOf(item.value).value, stringOf(recordOf(item.value).description, "")),
          }));
      }
    }
    const watch = [];
    for (const expression of this.watches) {
      watch.push({ expression, result: await this.evalOne(expression) });
    }
    const current = stack[0] ? { path: fileName(stringOf(frames[0]?.url, "")), line: stack[0].line } : undefined;
    if (current) {
      stack[0] = { ...stack[0], path: current.path, line: current.line };
    }
    return { status: "stopped", message: "paused", stack, variables, watch, console: [...this.console], current };
  }

  private async evalOne(expression: string): Promise<string> {
    try {
      if (this.kind === "python") {
        const stackBody = await this.request("stackTrace", { threadId: 1 });
        const frame = arrayOf(stackBody.body?.stackFrames)[0];
        const response = await this.request("evaluate", {
          expression,
          frameId: numberOf(frame?.id, 0),
          context: "repl",
        });
        const variable = recordOf(response.body?.result);
        return stringOf(
          variable.result,
          stringOf(variable.value, stringOf(response.body?.result, "")),
        );
      }
      const paused = [...this.cdpEvents].reverse().find((event) => event.method === "Debugger.paused");
      const frame = arrayOf(recordOf(paused?.params).callFrames)[0];
      const response = await this.cdp("Debugger.evaluateOnCallFrame", {
        callFrameId: stringOf(frame?.callFrameId, ""),
        expression,
      });
      const remote = recordOf(recordOf(response.result).result);
      return stringOf(remote.description, stringOf(remote.value, ""));
    } catch (error) {
      return error instanceof Error ? error.message : "evaluation failed";
    }
  }

  private request(command: string, args: Record<string, unknown>): Promise<DapMessage> {
    const seq = this.seq++;
    const payload = JSON.stringify({ seq, type: "request", command, arguments: args });
    this.socket?.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`);
    return this.waitFor((message) => message.type === "response" && message.request_seq === seq, 15000);
  }

  private waitForEvent(event: string, timeoutMs: number): Promise<DapMessage> {
    return this.waitFor((message) => message.type === "event" && message.event === event, timeoutMs);
  }

  private waitFor(match: (message: DapMessage) => boolean, timeoutMs: number): Promise<DapMessage> {
    const existing = this.inbox.find(match);
    if (existing) {
      this.inbox = this.inbox.filter((item) => item !== existing);
      return Promise.resolve(existing);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners = this.listeners.filter((item) => item.timer !== timer);
        reject(new Error("The debug adapter did not answer."));
      }, timeoutMs);
      this.listeners.push({ match, resolve, timer });
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = this.buffer.subarray(0, headerEnd).toString("utf8");
      const match = /Content-Length: (\d+)/i.exec(header);
      if (!match) return;
      const length = Number(match[1]);
      const start = headerEnd + 4;
      if (this.buffer.length < start + length) return;
      const raw = this.buffer.subarray(start, start + length).toString("utf8");
      this.buffer = this.buffer.subarray(start + length);
      const message = JSON.parse(raw) as DapMessage;
      const index = this.listeners.findIndex((item) => item.match(message));
      if (index < 0) {
        this.inbox.push(message);
        continue;
      }
      const [listener] = this.listeners.splice(index, 1);
      clearTimeout(listener.timer);
      listener.resolve(message);
    }
  }

  private cdp(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = this.cdpId++;
    this.webSocket?.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 15000);
      this.cdpWaiters.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) {
          const detail = recordOf(message.error);
          reject(new Error(stringOf(detail.message, "The inspector rejected the command.")));
          return;
        }
        resolve(message);
      });
    });
  }

  private waitForCdp(method: string, timeoutMs: number): Promise<Record<string, unknown>> {
    const existing = this.cdpEvents.find((event) => event.method === method);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} was not received`)), timeoutMs);
      const poll = setInterval(() => {
        const found = this.cdpEvents.find((event) => event.method === method);
        if (found) {
          clearInterval(poll);
          clearTimeout(timer);
          resolve(found);
        }
      }, 30);
    });
  }

  private capture(child: ChildProcess): void {
    child.stdout?.on("data", (chunk: Buffer) => {
      this.console.push(chunk.toString("utf8"));
    });
    child.on("exit", () => {
      this.stopped = false;
    });
  }

  private blank(status: DebugSnapshot["status"]): DebugSnapshot {
    return { status, message: status, stack: [], variables: [], watch: [], console: [...this.console] };
  }
}

function groupBreakpoints(points: DebugBreakpoint[], root: string): Array<{ path: string; lines: number[] }> {
  const groups = new Map<string, number[]>();
  for (const point of points) {
    const absolute = path.resolve(root, point.path);
    const lines = groups.get(absolute) ?? [];
    lines.push(point.line);
    groups.set(absolute, lines);
  }
  return [...groups.entries()].map(([filePath, lines]) => ({ path: filePath, lines }));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("No port"));
        return;
      }
      server.close(() => resolve(address.port));
    });
  });
}

function connectWhenReady(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const attempt = () => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => resolve(socket));
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - started > 10000) reject(new Error("debugpy did not listen"));
        else setTimeout(attempt, 40);
      });
    };
    attempt();
  });
}

function onceSocket(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The inspector socket failed.")), { once: true });
  });
}

function readInspectUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Node did not print an inspector URL.")), 10000);
    const onData = (chunk: Buffer) => {
      const match = /ws:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9-]+/.exec(chunk.toString("utf8"));
      if (!match) return;
      clearTimeout(timer);
      child.stderr?.off("data", onData);
      resolve(match[0]);
    };
    child.stderr?.on("data", onData);
  });
}

function arrayOf(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null);
}

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
  return {};
}

function stringOf(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : value === undefined || value === null ? fallback : String(value);
}

function numberOf(value: unknown, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

function pathToFileUrl(filePath: string): string {
  const parts = filePath.split(path.sep).map((part) => encodeURIComponent(part));
  return `file://${parts.join("/")}`;
}

function fileName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return url;
  }
}
