/** Runtime contracts implemented in Phase 1, plus the Phase 2 editor surface. */

import type {
  LanguageSupport,
  LspPosition,
  LspTextResult,
  SearchQuery,
  SearchResponse,
  SnapshotRecord,
  TerminalChunk,
  TerminalExit,
  TerminalSessionInfo,
  TextFile,
} from "./phase2";
import type { GitBlameLine, GitBranch, GitCommit, GitGutterHunk, GitStatus } from "./git";

export type ConnectionState = "connecting" | "connected" | "disconnected";

export interface ConnectionStatus {
  state: ConnectionState;
  detail?: string;
}

export interface RuntimeInfo {
  appVersion: string;
  platform: string;
  arch: string;
  backendUrl: string;
  dataDir: string;
  token: string | null;
  e2e: boolean;
  versions: {
    electron: string;
    chrome: string;
    node: string;
  };
}

export interface UiPreference {
  theme: "dark" | "light" | "hc-dark" | "hc-light";
}

export interface ProjectSession {
  rootId: string;
  rootPath: string;
  name: string;
}

export type EntryKind = "file" | "directory" | "symlink";

export interface DirectoryEntry {
  name: string;
  relativePath: string;
  kind: EntryKind;
  size: number | null;
  modifiedAt: string | null;
}

export interface DirectoryListing {
  entries: DirectoryEntry[];
  truncated: boolean;
}

export interface BackendRequest {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

export interface BackendResult {
  ok: boolean;
  status: number;
  body: unknown;
}

export interface ProjectRecord {
  id: string;
  name: string;
  rootPath: string;
  createdAt: string;
  lastOpenedAt: string;
  available: boolean;
}

export interface ProjectListResponse {
  projects: ProjectRecord[];
}

export interface HealthResponse {
  status: "ok" | "degraded";
  version: string;
  service: "harbor-backend";
  phase: 1;
  offlineCapable: true;
  uptimeSeconds: number;
  database: "ok" | "error";
  bindHost: string;
  ollama?: { reachable: boolean; modelsCount: number };
}

export interface NetworkRequiredFeature {
  id: string;
  description: string;
  implemented: boolean;
}

export interface MetaResponse {
  service: "harbor-backend";
  version: string;
  phase: number;
  dataDir: string;
  database: "ok" | "error";
  offlineCapable: true;
  networkRequired: NetworkRequiredFeature[];
}

export interface HelloPayload {
  service: "harbor-backend";
  version: string;
  serverTime: string;
}

export interface HeartbeatPayload {
  serverTime: string;
}

export type ServerEvent =
  | { type: "hello"; payload: HelloPayload }
  | { type: "heartbeat"; payload: HeartbeatPayload }
  | { type: "project.upserted"; payload: ProjectRecord }
  | { type: "project.removed"; payload: { id: string } }
  | { type: "error"; payload: { code: string; message: string } };

export interface FsEvent {
  rootId: string;
  type: "created" | "deleted" | "changed" | "ready" | "error";
  relativePath?: string;
  kind?: EntryKind;
  message?: string;
}

export interface DebugBreakpoint {
  path: string;
  line: number;
}

export interface DebugLaunch {
  rootId: string;
  type: "python" | "node";
  program: string;
  breakpoints: DebugBreakpoint[];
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

export type DebugAction = "continue" | "next" | "stepIn" | "stepOut" | "stop";

export interface HarborApi {
  getRuntime(): Promise<RuntimeInfo>;
  getUiPreference(): Promise<UiPreference>;
  setUiPreference(preference: UiPreference): Promise<void>;
  openProject(): Promise<ProjectSession | null>;
  reopenProject(rootPath: string): Promise<ProjectSession>;
  closeProject(rootId: string): Promise<void>;
  listDirectory(rootId: string, relativePath: string): Promise<DirectoryListing>;
  showInFolder(rootId: string, relativePath: string): Promise<void>;
  copyPath(rootId: string, relativePath: string, which: "absolute" | "relative"): Promise<void>;
  backendRequest(request: BackendRequest): Promise<BackendResult>;
  getBackendStatus(): Promise<ConnectionStatus>;
  onBackendStatus(listener: (status: ConnectionStatus) => void): () => void;
  onBackendEvent(listener: (event: ServerEvent) => void): () => void;
  onFsEvent(listener: (event: FsEvent) => void): () => void;
  onMenuCommand(listener: (commandId: string) => void): () => void;
  readFile(rootId: string, relativePath: string): Promise<TextFile>;
  writeFile(rootId: string, relativePath: string, text: string): Promise<TextFile>;
  createEntry(rootId: string, relativePath: string, kind: "file" | "directory"): Promise<void>;
  renameEntry(rootId: string, from: string, to: string, confirmed: boolean): Promise<void>;
  deleteEntry(rootId: string, relativePath: string, confirmed: boolean): Promise<void>;
  searchProject(rootId: string, query: SearchQuery): Promise<SearchResponse>;
  replaceInProject(rootId: string, query: SearchQuery, replacement: string, confirmed: boolean): Promise<{ replaced: number }>;
  listSnapshots(rootId: string, relativePath: string): Promise<SnapshotRecord[]>;
  readSnapshot(rootId: string, snapshotId: string): Promise<string>;
  restoreSnapshot(rootId: string, snapshotId: string): Promise<TextFile>;
  languageSupport(rootId: string, relativePath: string): Promise<LanguageSupport>;
  formatFile(rootId: string, relativePath: string, text: string): Promise<LspTextResult>;
  defineSymbol(rootId: string, relativePath: string, line: number, column: number, text: string): Promise<LspPosition | LspTextResult>;
  findReferences(rootId: string, relativePath: string, line: number, column: number, text: string): Promise<LspPosition[] | LspTextResult>;
  renameSymbol(rootId: string, relativePath: string, line: number, column: number, newName: string, text: string): Promise<LspTextResult>;
  startTerminal(rootId: string, shell?: string): Promise<TerminalSessionInfo>;
  writeTerminal(sessionId: string, data: string): Promise<void>;
  resizeTerminal(sessionId: string, cols: number, rows: number): Promise<void>;
  stopTerminal(sessionId: string): Promise<void>;
  onTerminalData(listener: (chunk: TerminalChunk) => void): () => void;
  onTerminalExit(listener: (event: TerminalExit) => void): () => void;
  gitStatus(rootId: string): Promise<GitStatus>;
  gitDiff(rootId: string, relativePath: string, staged: boolean): Promise<string>;
  gitHeadFile(rootId: string, relativePath: string): Promise<string>;
  gitStage(rootId: string, relativePath: string, stage: boolean): Promise<void>;
  gitCommit(rootId: string, message: string): Promise<string>;
  gitBranches(rootId: string): Promise<GitBranch[]>;
  gitCreateBranch(rootId: string, name: string): Promise<void>;
  gitSwitch(rootId: string, name: string): Promise<void>;
  gitLog(rootId: string): Promise<GitCommit[]>;
  gitBlame(rootId: string, relativePath: string): Promise<GitBlameLine[]>;
  gitGutter(rootId: string, relativePath: string): Promise<GitGutterHunk[]>;
  gitPull(rootId: string, confirmed: boolean): Promise<string>;
  gitPush(rootId: string, confirmed: boolean): Promise<string>;
  readUserSettings(): Promise<import("./phase2").EditorSettings>;
  writeUserSettings(settings: import("./phase2").EditorSettings): Promise<import("./phase2").EditorSettings>;
  readWorkspaceSettings(rootId: string): Promise<import("./phase2").EditorSettings | null>;
  writeWorkspaceSettings(rootId: string, settings: import("./phase2").EditorSettings): Promise<import("./phase2").EditorSettings>;
  setWindowZoom(factor: number): Promise<number>;
  listProjectFiles(rootId: string): Promise<string[]>;
  debugStart(launch: DebugLaunch): Promise<DebugSnapshot>;
  debugAction(action: DebugAction): Promise<DebugSnapshot>;
  debugEvaluate(expression: string): Promise<DebugSnapshot>;
  debugWatch(expressions: string[]): Promise<DebugSnapshot>;
  onDebugEvent(listener: (snapshot: DebugSnapshot) => void): () => void;
  languageHover(rootId: string, relativePath: string, line: number, column: number, text: string): Promise<{ contents?: string; message?: string }>;
  languageComplete(rootId: string, relativePath: string, line: number, column: number, text: string): Promise<{ items?: string[]; message?: string }>;
  languageDiagnostics(rootId: string, relativePath: string, text: string): Promise<Array<{ message: string; line: number; severity: "error" | "warning" }>>;
  readWizard(): Promise<{ completed: boolean; cloudNoticeAccepted: boolean }>;
  writeWizard(value: { completed?: boolean; cloudNoticeAccepted?: boolean }): Promise<{ completed: boolean; cloudNoticeAccepted: boolean }>;
  wizardAutoOpen(): boolean;
  machineProfile(): Promise<{ ramBytes: number; tier: "low" | "mid" | "high"; gpu: string | null }>;
  cloudCatalog(): Promise<{ providers: Array<{ id: string; label: string; keyHint: string; freeNote: string }>; models: Array<{ id: string; provider: string; displayName: string; license: string; goodAt: string; size: string; freeLimit: string }>; saved: string[] }>;
  saveCloudKey(provider: string, key: string): Promise<{ saved: string }>;
  forgetCloudKey(provider: string): Promise<{ saved: string[] }>;
  completeCloud(modelId: string, prompt: string): Promise<{ text: string }>;
  restartBackend(): Promise<{ restarting: boolean }>;
  openBackendLogs(): Promise<{ opened: boolean }>;
}
