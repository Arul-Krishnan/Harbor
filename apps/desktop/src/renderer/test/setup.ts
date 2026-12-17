import type { HarborApi } from "@harbor/contracts";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { useConnectionStore } from "../store/connection-store";
import { useUiStore } from "../store/ui-store";

export function installDesktopMock(): HarborApi {
  const api: HarborApi = {
    getRuntime: async () => ({
      appVersion: "0.1.0",
      platform: "linux",
      arch: "x64",
      backendUrl: "http://127.0.0.1:8765",
      dataDir: "/tmp/harbor",
      token: null,
      e2e: false,
      versions: { electron: "45.0.0", chrome: "0", node: "22.0.0" },
    }),
    getUiPreference: async () => ({ theme: "dark" }),
    setUiPreference: async () => undefined,
    openProject: async () => null,
    reopenProject: async (rootPath) => ({ rootId: "root-1", rootPath, name: "demo" }),
    closeProject: async () => undefined,
    listDirectory: async () => ({ entries: [], truncated: false }),
    showInFolder: async () => undefined,
    copyPath: async () => undefined,
    backendRequest: async () => ({ ok: true, status: 200, body: { projects: [] } }),
    getBackendStatus: async () => ({ state: "connected" }),
    onBackendStatus: () => () => undefined,
    onBackendEvent: () => () => undefined,
    onFsEvent: () => () => undefined,
    onMenuCommand: () => () => undefined,
    readFile: async () => ({ relativePath: "README.md", text: "", byteLength: 0, language: "markdown" }),
    writeFile: async (_rootId, relativePath, text) => ({ relativePath, text, byteLength: text.length, language: "plaintext" }),
    createEntry: async () => undefined,
    renameEntry: async () => undefined,
    deleteEntry: async () => undefined,
    searchProject: async () => ({ matches: [], truncated: false, filesScanned: 0 }),
    replaceInProject: async () => ({ replaced: 0 }),
    listSnapshots: async () => [],
    readSnapshot: async () => "",
    restoreSnapshot: async () => ({ relativePath: "README.md", text: "", byteLength: 0, language: "markdown" }),
    languageSupport: async () => ({ mode: "none", detail: "No language server is configured for this file." }),
    formatFile: async () => ({ message: "No language server is configured for this file." }),
    defineSymbol: async () => ({ message: "No language server is configured for this file." }),
    findReferences: async () => ({ message: "No language server is configured for this file." }),
    renameSymbol: async () => ({ message: "No language server is configured for this file." }),
    startTerminal: async () => ({
      id: "term-1",
      cwd: "/tmp/demo",
      shell: "/bin/bash",
      sandboxed: false,
      timeoutMs: 1000,
      message: "Terminal",
    }),
    writeTerminal: async () => undefined,
    resizeTerminal: async () => undefined,
    stopTerminal: async () => undefined,
    onTerminalData: () => () => undefined,
    onTerminalExit: () => () => undefined,
    gitStatus: async () => ({ available: false, detail: "Not a repository", branch: null, files: [] }),
    gitDiff: async () => "",
    gitHeadFile: async () => "",
    gitStage: async () => undefined,
    gitCommit: async () => "",
    gitBranches: async () => [],
    gitCreateBranch: async () => undefined,
    gitSwitch: async () => undefined,
    gitLog: async () => [],
    gitBlame: async () => [],
    gitGutter: async () => [],
    gitPull: async () => "",
    gitPush: async () => "",
    readUserSettings: async () => ({
      fontSize: 13,
      fontFamily: "monospace",
      lineHeight: 0,
      tabSize: 2,
      insertSpaces: true,
      wordWrap: "off",
      minimap: true,
      lineNumbers: "on",
      renderWhitespace: "none",
      cursorStyle: "line",
      autoSave: "off",
      formatOnSave: false,
      bracketPairColorization: true,
      stickyScroll: false,
      theme: "dark",
      zoomFactor: 1,
      keybindings: {},
    }),
    writeUserSettings: async (settings) => settings,
    readWorkspaceSettings: async () => null,
    writeWorkspaceSettings: async (_rootId, settings) => settings,
    setWindowZoom: async (factor) => factor,
    listProjectFiles: async () => ["README.md"],
    debugStart: async () => ({ status: "exited", message: "", stack: [], variables: [], watch: [], console: [] }),
    debugAction: async () => ({ status: "exited", message: "", stack: [], variables: [], watch: [], console: [] }),
    debugEvaluate: async () => ({ status: "exited", message: "", stack: [], variables: [], watch: [], console: [] }),
    debugWatch: async () => ({ status: "exited", message: "", stack: [], variables: [], watch: [], console: [] }),
    onDebugEvent: () => () => undefined,
    languageHover: async () => ({ contents: "" }),
    languageComplete: async () => ({ items: [] }),
    languageDiagnostics: async () => [],
    readWizard: async () => ({ completed: true, cloudNoticeAccepted: false }),
    writeWizard: async (value) => ({ completed: true, cloudNoticeAccepted: false, ...value }),
    wizardAutoOpen: () => false,
    machineProfile: async () => ({ ramBytes: 8 * 1024 ** 3, tier: "low" as const, gpu: null }),
    cloudCatalog: async () => ({ providers: [], models: [], saved: [] }),
    saveCloudKey: async (provider) => ({ saved: provider }),
    forgetCloudKey: async () => ({ saved: [] }),
    completeCloud: async () => ({ text: "" }),
    restartBackend: async () => ({ restarting: true }),
    openBackendLogs: async () => ({ opened: true }),
  };
  window.harbor = api;
  return api;
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.dataset.theme = "dark";
  installDesktopMock();
  useConnectionStore.setState({
    status: { state: "connecting" },
    health: null,
    meta: null,
    lines: [],
    projectsEpoch: 0,
  });
  useUiStore.setState({
    theme: "dark",
    paletteOpen: false,
    aboutOpen: false,
    activeActivity: "explorer",
    sidebarVisible: true,
    panelVisible: true,
  });
});

afterEach(() => {
  cleanup();
});
