import { contextBridge, ipcRenderer } from "electron";
import type {
  BackendRequest,
  BackendResult,
  ConnectionStatus,
  DirectoryListing,
  FsEvent,
  HarborApi,
  ProjectSession,
  RuntimeInfo,
  ServerEvent,
  UiPreference,
} from "@harbor/contracts";

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: unknown, payload: T) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api: HarborApi = {
  getRuntime: () => ipcRenderer.invoke("runtime:get") as Promise<RuntimeInfo>,
  getUiPreference: () => Promise.resolve({ theme: ipcRenderer.sendSync("ui:get-theme") as UiPreference["theme"] }),
  setUiPreference: (preference) => ipcRenderer.invoke("ui:set-preference", preference) as Promise<void>,
  openProject: () => ipcRenderer.invoke("project:open") as Promise<ProjectSession | null>,
  reopenProject: (rootPath) => ipcRenderer.invoke("project:reopen", rootPath) as Promise<ProjectSession>,
  closeProject: (rootId) => ipcRenderer.invoke("project:close", rootId) as Promise<void>,
  listDirectory: (rootId, relativePath) =>
    ipcRenderer.invoke("project:list-directory", rootId, relativePath) as Promise<DirectoryListing>,
  showInFolder: (rootId, relativePath) =>
    ipcRenderer.invoke("project:show-in-folder", rootId, relativePath) as Promise<void>,
  copyPath: (rootId, relativePath, which) =>
    ipcRenderer.invoke("project:copy-path", rootId, relativePath, which) as Promise<void>,
  backendRequest: (request: BackendRequest) =>
    ipcRenderer.invoke("backend:request", request) as Promise<BackendResult>,
  getBackendStatus: () => ipcRenderer.invoke("backend:status") as Promise<ConnectionStatus>,
  onBackendStatus: (listener) => subscribe<ConnectionStatus>("backend:status", listener),
  onBackendEvent: (listener) => subscribe<ServerEvent>("backend:event", listener),
  onFsEvent: (listener) => subscribe<FsEvent>("fs:event", listener),
  onMenuCommand: (listener) => subscribe<string>("menu:command", listener),
  readFile: (rootId, relativePath) => ipcRenderer.invoke("file:read", rootId, relativePath),
  writeFile: (rootId, relativePath, text) => ipcRenderer.invoke("file:write", rootId, relativePath, text),
  createEntry: (rootId, relativePath, kind) => ipcRenderer.invoke("file:create", rootId, relativePath, kind),
  renameEntry: (rootId, from, to, confirmed) => ipcRenderer.invoke("file:rename", rootId, from, to, confirmed),
  deleteEntry: (rootId, relativePath, confirmed) => ipcRenderer.invoke("file:delete", rootId, relativePath, confirmed),
  searchProject: (rootId, query) => ipcRenderer.invoke("file:search", rootId, query),
  replaceInProject: (rootId, query, replacement, confirmed) =>
    ipcRenderer.invoke("file:replace", rootId, query, replacement, confirmed),
  listSnapshots: (rootId, relativePath) => ipcRenderer.invoke("file:snapshots", rootId, relativePath),
  readSnapshot: (rootId, snapshotId) => ipcRenderer.invoke("file:snapshot-read", rootId, snapshotId),
  restoreSnapshot: (rootId, snapshotId) => ipcRenderer.invoke("file:snapshot-restore", rootId, snapshotId),
  languageSupport: (rootId, relativePath) => ipcRenderer.invoke("lsp:support", rootId, relativePath),
  formatFile: (rootId, relativePath, text) => ipcRenderer.invoke("lsp:format", rootId, relativePath, text),
  defineSymbol: (rootId, relativePath, line, column, text) =>
    ipcRenderer.invoke("lsp:definition", rootId, relativePath, line, column, text),
  findReferences: (rootId, relativePath, line, column, text) =>
    ipcRenderer.invoke("lsp:references", rootId, relativePath, line, column, text),
  renameSymbol: (rootId, relativePath, line, column, newName, text) =>
    ipcRenderer.invoke("lsp:rename", rootId, relativePath, line, column, newName, text),
  startTerminal: (rootId, shell) => ipcRenderer.invoke("terminal:start", rootId, shell),
  writeTerminal: (sessionId, data) => ipcRenderer.invoke("terminal:write", sessionId, data),
  resizeTerminal: (sessionId, cols, rows) => ipcRenderer.invoke("terminal:resize", sessionId, cols, rows),
  stopTerminal: (sessionId) => ipcRenderer.invoke("terminal:stop", sessionId),
  onTerminalData: (listener) => subscribe("terminal:data", listener),
  onTerminalExit: (listener) => subscribe("terminal:exit", listener),
  gitStatus: (rootId) => ipcRenderer.invoke("git:status", rootId),
  gitDiff: (rootId, relativePath, staged) => ipcRenderer.invoke("git:diff", rootId, relativePath, staged),
  gitHeadFile: (rootId, relativePath) => ipcRenderer.invoke("git:head", rootId, relativePath),
  gitStage: (rootId, relativePath, stage) => ipcRenderer.invoke("git:stage", rootId, relativePath, stage),
  gitCommit: (rootId, message) => ipcRenderer.invoke("git:commit", rootId, message),
  gitBranches: (rootId) => ipcRenderer.invoke("git:branches", rootId),
  gitCreateBranch: (rootId, name) => ipcRenderer.invoke("git:branch", rootId, name),
  gitSwitch: (rootId, name) => ipcRenderer.invoke("git:switch", rootId, name),
  gitLog: (rootId) => ipcRenderer.invoke("git:log", rootId),
  gitBlame: (rootId, relativePath) => ipcRenderer.invoke("git:blame", rootId, relativePath),
  gitGutter: (rootId, relativePath) => ipcRenderer.invoke("git:gutter", rootId, relativePath),
  gitPull: (rootId, confirmed) => ipcRenderer.invoke("git:pull", rootId, confirmed),
  gitPush: (rootId, confirmed) => ipcRenderer.invoke("git:push", rootId, confirmed),
  readUserSettings: () => ipcRenderer.invoke("settings:read"),
  writeUserSettings: (settings) => ipcRenderer.invoke("settings:write", settings),
  readWorkspaceSettings: (rootId) => ipcRenderer.invoke("settings:workspace-read", rootId),
  writeWorkspaceSettings: (rootId, settings) => ipcRenderer.invoke("settings:workspace-write", rootId, settings),
  setWindowZoom: (factor) => ipcRenderer.invoke("window:zoom", factor),
  listProjectFiles: (rootId) => ipcRenderer.invoke("project:files", rootId),
  debugStart: (launch) => ipcRenderer.invoke("debug:start", launch),
  debugAction: (action) => ipcRenderer.invoke("debug:action", action),
  debugEvaluate: (expression) => ipcRenderer.invoke("debug:evaluate", expression),
  debugWatch: (expressions) => ipcRenderer.invoke("debug:watch", expressions),
  onDebugEvent: (listener) => subscribe("debug:event", listener),
  languageHover: (rootId, relativePath, line, column, text) => ipcRenderer.invoke("lsp:hover", rootId, relativePath, line, column, text),
  languageComplete: (rootId, relativePath, line, column, text) => ipcRenderer.invoke("lsp:complete", rootId, relativePath, line, column, text),
  languageDiagnostics: (rootId, relativePath, text) => ipcRenderer.invoke("lsp:diagnostics", rootId, relativePath, text),
  readWizard: () => ipcRenderer.invoke("wizard:read"),
  writeWizard: (value) => ipcRenderer.invoke("wizard:write", value),
  wizardAutoOpen: () => process.env.HARBOR_WIZARD === "1" || process.env.HARBOR_E2E !== "1",
  machineProfile: () => ipcRenderer.invoke("machine:profile"),
  cloudCatalog: () => ipcRenderer.invoke("cloud:catalog"),
  saveCloudKey: (provider, key) => ipcRenderer.invoke("cloud:save-key", provider, key),
  forgetCloudKey: (provider) => ipcRenderer.invoke("cloud:forget-key", provider),
  completeCloud: (modelId, prompt) => ipcRenderer.invoke("cloud:complete", modelId, prompt),
  restartBackend: () => ipcRenderer.invoke("backend:restart"),
  openBackendLogs: () => ipcRenderer.invoke("backend:open-logs"),
};

contextBridge.exposeInMainWorld("harbor", api);

const theme = ipcRenderer.sendSync("ui:get-theme") as string;
if (theme === "light" || theme === "dark" || theme === "hc-dark" || theme === "hc-light") {
  document.documentElement.dataset.theme = theme;
}
