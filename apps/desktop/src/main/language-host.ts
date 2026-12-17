import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { LanguageSupport, LspPosition, LspTextResult } from "@harbor/contracts";

interface ServerSpec {
  extensions: string[];
  command: string;
  args: string[];
}

interface TextEdit {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  newText: string;
}

const BUILTIN = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const LANGUAGE_IDS: Record<string, string> = {
  ts: "typescript",
  tsx: "typescriptreact",
  js: "javascript",
  jsx: "javascriptreact",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  pyi: "python",
  json: "json",
  html: "html",
  css: "css",
};

export function loadLanguageServers(dataDir: string): ServerSpec[] {
  try {
    const raw = readFileSync(path.join(dataDir, "language-servers.json"), "utf8");
    const parsed = JSON.parse(raw) as { servers?: unknown };
    if (!Array.isArray(parsed.servers)) return [];
    return parsed.servers.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const record = item as { extensions?: unknown; command?: unknown; args?: unknown };
      if (typeof record.command !== "string" || !safeCommand(record.command)) return [];
      const extensions = Array.isArray(record.extensions)
        ? record.extensions.filter((entry): entry is string => typeof entry === "string" && entry.startsWith("."))
        : [];
      const args = Array.isArray(record.args) ? record.args.filter((entry): entry is string => typeof entry === "string") : [];
      if (extensions.length === 0) return [];
      return [{ extensions, command: record.command, args }];
    });
  } catch {
    return [];
  }
}

export function bundledLanguageServers(): ServerSpec[] {
  const root = languageModuleRoot();
  if (!root) return [];
  const entries: Array<[string, string[]]> = [
    ["typescript-language-server/lib/cli.mjs", [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]],
    ["pyright/langserver.index.js", [".py", ".pyi"]],
    ["vscode-langservers-extracted/bin/vscode-json-language-server", [".json", ".jsonc"]],
    ["vscode-langservers-extracted/bin/vscode-html-language-server", [".html", ".htm"]],
    ["vscode-langservers-extracted/bin/vscode-css-language-server", [".css", ".scss", ".less"]],
  ];
  return entries.flatMap(([relative, extensions]) => {
    const script = path.join(root, relative);
    if (!existsSync(script)) return [];
    return [{ extensions, command: process.execPath, args: [script, "--stdio"] }];
  });
}

function languageModuleRoot(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../node_modules"),
    path.resolve(here, "../../../node_modules"),
    process.resourcesPath ? path.join(process.resourcesPath, "app.asar.unpacked", "node_modules") : "",
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(path.join(candidate, "typescript-language-server", "lib", "cli.mjs"))) ?? null;
}

export function describeSupport(relativePath: string, servers: ServerSpec[]): LanguageSupport {
  const extension = path.posix.extname(relativePath).toLowerCase();
  const server = servers.find((item) => item.extensions.includes(extension));
  if (server) {
    return { mode: "server", detail: `Language server: ${path.basename(server.args[0] ?? server.command)}` };
  }
  if (BUILTIN.has(extension)) {
    return {
      mode: "builtin",
      detail: "TypeScript and JavaScript use Monaco's built-in language service.",
    };
  }
  return {
    mode: "none",
    detail: `No language server is configured for ${extension || "this file"}. Add language-servers.json in the Harbor data directory. TypeScript and JavaScript use the built-in service.`,
  };
}

export class LanguageHost {
  private readonly clients = new Map<string, LspSession>();

  constructor(private readonly dataDir: string) {}

  support(relativePath: string): LanguageSupport {
    return describeSupport(relativePath, this.serverList());
  }

  async format(root: string, relativePath: string, text: string): Promise<LspTextResult> {
    const session = await this.sessionFor(root, relativePath);
    if (!session) return { message: this.support(relativePath).detail };
    await session.open(root, relativePath, text);
    const edits = await session.request<TextEdit[] | null>("textDocument/formatting", {
      textDocument: { uri: fileUri(root, relativePath) },
      options: { tabSize: 2, insertSpaces: true },
    });
    if (!edits) return { text };
    return { text: applyEdits(text, edits) };
  }

  async definition(root: string, relativePath: string, line: number, column: number, text: string): Promise<LspPosition | LspTextResult> {
    const session = await this.sessionFor(root, relativePath);
    if (!session) return { message: this.support(relativePath).detail };
    await session.open(root, relativePath, text);
    const result = await session.request<LspLocation | LspLocation[] | null>("textDocument/definition", {
      textDocument: { uri: fileUri(root, relativePath) },
      position: { line: line - 1, character: column - 1 },
    });
    const location = Array.isArray(result) ? result[0] : result;
    if (!location?.uri) return { message: "The language server did not return a definition." };
    return toPosition(root, location);
  }

  async references(root: string, relativePath: string, line: number, column: number, text: string): Promise<LspPosition[] | LspTextResult> {
    const session = await this.sessionFor(root, relativePath);
    if (!session) return { message: this.support(relativePath).detail };
    await session.open(root, relativePath, text);
    const result = await session.request<LspLocation[] | null>("textDocument/references", {
      textDocument: { uri: fileUri(root, relativePath) },
      position: { line: line - 1, character: column - 1 },
      context: { includeDeclaration: true },
    });
    return (result ?? []).map((location) => toPosition(root, location));
  }

  async hover(root: string, relativePath: string, line: number, column: number, text: string): Promise<{ contents: string } | LspTextResult> {
    const session = await this.sessionFor(root, relativePath);
    if (!session) return { message: this.support(relativePath).detail };
    await session.open(root, relativePath, text);
    const result = await session.request<{ contents?: { value?: string } | string } | null>("textDocument/hover", {
      textDocument: { uri: fileUri(root, relativePath) },
      position: { line: line - 1, character: column - 1 },
    });
    const contents = typeof result?.contents === "string" ? result.contents : result?.contents?.value ?? "";
    return { contents };
  }

  async complete(root: string, relativePath: string, line: number, column: number, text: string): Promise<{ items: string[] } | LspTextResult> {
    const session = await this.sessionFor(root, relativePath);
    if (!session) return { message: this.support(relativePath).detail };
    await session.open(root, relativePath, text);
    const result = await session.request<{ items?: Array<{ label?: string }> } | null>("textDocument/completion", {
      textDocument: { uri: fileUri(root, relativePath) },
      position: { line: line - 1, character: column - 1 },
    });
    return { items: (result?.items ?? []).map((item) => item.label ?? "").filter(Boolean).slice(0, 40) };
  }

  async diagnostics(root: string, relativePath: string, text: string): Promise<Array<{ message: string; line: number; severity: "error" | "warning" }>> {
    const session = await this.sessionFor(root, relativePath);
    if (!session) return [];
    await session.open(root, relativePath, text);
    const uri = fileUri(root, relativePath);
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const found = session.diagnostics(uri);
      if (found.length > 0) return found;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return session.diagnostics(uri);
  }

  async rename(root: string, relativePath: string, line: number, column: number, newName: string, text: string): Promise<LspTextResult> {
    const session = await this.sessionFor(root, relativePath);
    if (!session) return { message: this.support(relativePath).detail };
    await session.open(root, relativePath, text);
    const result = await session.request<{ changes?: Record<string, TextEdit[]> } | null>("textDocument/rename", {
      textDocument: { uri: fileUri(root, relativePath) },
      position: { line: line - 1, character: column - 1 },
      newName,
    });
    const edits = result?.changes?.[fileUri(root, relativePath)] ?? [];
    if (edits.length === 0) return { message: "The language server did not rename this symbol." };
    return { text: applyEdits(text, edits) };
  }

  stopAll(): void {
    for (const session of this.clients.values()) session.stop();
    this.clients.clear();
  }

  private serverList(): ServerSpec[] {
    const configured = loadLanguageServers(this.dataDir);
    return configured.length > 0 ? configured : bundledLanguageServers();
  }

  private async sessionFor(root: string, relativePath: string): Promise<LspSession | null> {
    const extension = path.posix.extname(relativePath).toLowerCase();
    const spec = this.serverList().find((item) => item.extensions.includes(extension));
    if (!spec) return null;
    const key = `${spec.command}\0${spec.args.join("\0")}`;
    const existing = this.clients.get(key);
    if (existing) return existing;
    const session = await LspSession.start(spec, root);
    this.clients.set(key, session);
    return session;
  }
}

interface LspLocation {
  uri: string;
  range: { start: { line: number; character: number } };
}

class LspSession {
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private readonly opened = new Set<string>();
  private readonly diagnosticItems = new Map<string, Array<{ message: string; line: number; severity: "error" | "warning" }>>();

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.on("data", (chunk: Buffer) => this.ingest(chunk));
    child.on("exit", () => {
      for (const pending of this.pending.values()) pending.reject(new Error("The language server exited."));
      this.pending.clear();
    });
  }

  static async start(spec: ServerSpec, root: string): Promise<LspSession> {
    const child = spawn(spec.command, spec.args, {
      cwd: root,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    const session = new LspSession(child);
    const rootUri = pathToFileURL(root).toString();
    await session.request("initialize", {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: "harbor" }],
      capabilities: {
        textDocument: {
          synchronization: { didSave: true },
          publishDiagnostics: { relatedInformation: true },
          rename: { prepareSupport: false },
          hover: { contentFormat: ["plaintext", "markdown"] },
          completion: { completionItem: { snippetSupport: false } },
        },
      },
    });
    session.notify("initialized", {});
    return session;
  }

  async open(root: string, relativePath: string, text: string): Promise<void> {
    const uri = fileUri(root, relativePath);
    const extension = path.posix.extname(relativePath).slice(1);
    const languageId = LANGUAGE_IDS[extension] ?? (extension || "plaintext");
    if (this.opened.has(uri)) {
      this.notify("textDocument/didChange", {
        textDocument: { uri, version: Date.now() },
        contentChanges: [{ text }],
      });
      return;
    }
    this.opened.add(uri);
    this.notify("textDocument/didOpen", {
      textDocument: { uri, languageId, version: 1, text },
    });
  }

  request<T>(method: string, params: unknown): Promise<T> {
    const id = this.nextId;
    this.nextId += 1;
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
    });
    this.send({ jsonrpc: "2.0", id, method, params });
    return promise;
  }

  diagnostics(uri: string): Array<{ message: string; line: number; severity: "error" | "warning" }> {
    return this.diagnosticItems.get(uri) ?? [];
  }

  stop(): void {
    this.child.kill();
  }

  private notify(method: string, params: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  private send(message: unknown): void {
    const json = JSON.stringify(message);
    this.child.stdin.write(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`);
  }

  private ingest(chunk: Buffer): void {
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
      const body = this.buffer.subarray(start, start + length).toString("utf8");
      this.buffer = this.buffer.subarray(start + length);
      this.dispatch(JSON.parse(body) as { id?: number; result?: unknown; error?: { message?: string } });
    }
  }

  private dispatch(message: {
    id?: number;
    method?: string;
    params?: { uri?: string; diagnostics?: Array<{ message?: string; severity?: number; range?: { start?: { line?: number } } }> };
    result?: unknown;
    error?: { message?: string };
  }): void {
    if (message.method === "textDocument/publishDiagnostics" && message.params?.uri) {
      const items = (message.params.diagnostics ?? []).map((item) => ({
        message: item.message ?? "Diagnostic",
        line: (item.range?.start?.line ?? 0) + 1,
        severity: item.severity === 1 ? "error" as const : "warning" as const,
      }));
      this.diagnosticItems.set(message.params.uri, items);
      return;
    }
    if (message.id === undefined) return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message ?? "Language server error."));
    else pending.resolve(message.result);
  }
}

function safeCommand(command: string): boolean {
  if (command.includes("\0") || command.includes(" ")) return false;
  if (path.isAbsolute(command)) return true;
  return /^[A-Za-z0-9._+-]+$/.test(command);
}

function fileUri(root: string, relativePath: string): string {
  return pathToFileURL(path.join(root, ...relativePath.split("/"))).toString();
}

function toPosition(root: string, location: LspLocation): LspPosition {
  const filePath = new URL(location.uri).pathname;
  const relativePath = path.relative(root, filePath).split(path.sep).join("/");
  return {
    relativePath,
    line: location.range.start.line + 1,
    column: location.range.start.character + 1,
  };
}

function applyEdits(text: string, edits: TextEdit[]): string {
  const lines = text.split("\n");
  const ordered = [...edits].sort((left, right) => {
    if (left.range.start.line !== right.range.start.line) return right.range.start.line - left.range.start.line;
    return right.range.start.character - left.range.start.character;
  });
  for (const edit of ordered) {
    const startLine = edit.range.start.line;
    const endLine = edit.range.end.line;
    const start = lines[startLine] ?? "";
    const end = lines[endLine] ?? "";
    const merged = start.slice(0, edit.range.start.character) + edit.newText + end.slice(edit.range.end.character);
    lines.splice(startLine, endLine - startLine + 1, ...merged.split("\n"));
  }
  return lines.join("\n");
}
