import { app, BrowserWindow, Menu, ipcMain, safeStorage, session, shell } from "electron";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { BackendRequest, UiPreference } from "@harbor/contracts";
import { startLocalBackend } from "./backend-launch";
import { BackendProxy } from "./backend-proxy";
import {
  createEntry,
  deleteEntry,
  readProjectFile,
  renameEntry,
  writeProjectFile,
} from "./file-service";
import {
  gitBlame,
  gitBranches,
  gitCommit,
  gitCreateBranch,
  gitDiff,
  gitGutter,
  gitHeadFile,
  gitLog,
  gitPull,
  gitPush,
  gitStage,
  gitStatus,
  gitSwitch,
} from "./git-service";
import { HistoryStore } from "./history-store";
import { LanguageHost } from "./language-host";
import { createLogger } from "./logger";
import { readUiPreference, writeUiPreference } from "./preferences";
import { readUserSettings, readWorkspaceSettings, writeUserSettings, writeWorkspaceSettings } from "./settings-file";
import { resolveLogDir } from "../shared/log-path";
import { clampZoom } from "../shared/editor-settings";
import { ProjectHost } from "./project-host";
import { listProjectFiles, replaceInProject, searchProject } from "./search-service";
import { TerminalHost } from "./terminal-host";
import { cloudKeyProviders, forgetCloudKey, saveCloudKey } from "./cloud-keys";
import { completeCloud } from "./cloud-client";
import { readWizard, writeWizard } from "./wizard-file";
import { CLOUD_MODELS, CLOUD_PROVIDERS } from "../shared/cloud-catalog";
import { DebugSession } from "./debug-session";
import { assertLoopbackBackendUrl, resolveBackendUrl } from "../shared/backend-policy";
import { resolveContained } from "../shared/contained-path";

const isE2E = process.env.HARBOR_E2E === "1" && !app.isPackaged;
const home = process.env.HOME || process.env.USERPROFILE || app.getPath("home");
const dataDir = process.env.HARBOR_DATA_DIR || path.join(home, ".harbor");
const backendUrl = resolveBackendUrl(process.env);
const allowRemote = process.env.HARBOR_ALLOW_REMOTE === "1";

if (process.env.HARBOR_DATA_DIR || isE2E) {
  app.setPath("userData", path.join(dataDir, "electron-profile"));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  boot();
}

function boot(): void {
  const logger = createLogger(resolveLogDir(process.platform, app.getPath("appData"), dataDir));
  let mainWindow: BrowserWindow | null = null;

  function broadcast(channel: string, payload: unknown): void {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(channel, payload);
      }
    }
  }

  const projects = new ProjectHost((event) => broadcast("fs:event", event));
  const history = new HistoryStore(dataDir);
  const languages = new LanguageHost(dataDir);
  const terminals = new TerminalHost();
  const backend = new BackendProxy(backendUrl, dataDir, allowRemote, broadcast);
  const backendProcess = startLocalBackend({
    resourcesPath: process.resourcesPath,
    dataDir,
    platform: process.platform,
    packaged: app.isPackaged,
    env: process.env,
    log: (line) => logger.info(line),
    onExit: (code) => {
      if (code !== 0 && code !== null) {
        broadcast("backend:service-exit", { code });
      }
    },
  });

  function changeZoom(window: BrowserWindow, delta: number, reset = false): void {
    const zoom = clampZoom(reset ? 1 : window.webContents.getZoomFactor() + delta);
    window.webContents.setZoomFactor(zoom);
    writeUserSettings(dataDir, { ...readUserSettings(dataDir), zoomFactor: zoom });
  }

  function createWindow(): void {
    const preference = readUiPreference(dataDir);
    const window = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 960,
      minHeight: 640,
      show: false,
      autoHideMenuBar: false,
      backgroundColor: preference.theme === "light" ? "#f4f3ef" : "#16171b",
      title: "Harbor",
      webPreferences: {
        preload: path.join(__dirname, "../preload/index.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    mainWindow = window;
    window.on("ready-to-show", () => {
      window.webContents.setZoomFactor(clampZoom(readUserSettings(dataDir).zoomFactor));
      window.show();
    });
    window.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || (!input.control && !input.meta)) return;
      if (input.key === "=" || input.key === "+") {
        event.preventDefault();
        changeZoom(window, 0.1);
      } else if (input.key === "-" || input.key === "_") {
        event.preventDefault();
        changeZoom(window, -0.1);
      } else if (input.key === "0") {
        event.preventDefault();
        changeZoom(window, 0, true);
      }
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://") || url.startsWith("http://")) {
        void shell.openExternal(url);
      }
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      const devUrl = process.env.ELECTRON_RENDERER_URL;
      if ((devUrl && url.startsWith(devUrl)) || url.startsWith("file:")) {
        return;
      }
      event.preventDefault();
    });
    if (process.env.ELECTRON_RENDERER_URL) {
      void window.loadURL(process.env.ELECTRON_RENDERER_URL);
    } else {
      void window.loadFile(path.join(__dirname, "../renderer/index.html"));
    }
  }

  function sendCommand(commandId: string): void {
    mainWindow?.webContents.send("menu:command", commandId);
  }

  function installMenu(): void {
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: "File",
        submenu: [
          { label: "Open Folder…", accelerator: "CmdOrCtrl+O", click: () => sendCommand("file.openFolder") },
          { label: "Close Folder", accelerator: "CmdOrCtrl+Shift+W", click: () => sendCommand("project.close") },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "View",
        submenu: [
          {
            label: "Command Palette",
            accelerator: "CmdOrCtrl+Shift+P",
            click: () => sendCommand("view.commandPalette"),
          },
          { label: "Explorer", accelerator: "CmdOrCtrl+Shift+E", click: () => sendCommand("view.explorer") },
          { label: "Search", accelerator: "CmdOrCtrl+Shift+F", click: () => sendCommand("view.search") },
          { label: "Settings", accelerator: "CmdOrCtrl+,", click: () => sendCommand("view.settings") },
          { type: "separator" },
          { label: "Toggle Sidebar", accelerator: "CmdOrCtrl+B", click: () => sendCommand("view.toggleSidebar") },
          { label: "Toggle Panel", accelerator: "CmdOrCtrl+J", click: () => sendCommand("view.togglePanel") },
          { label: "Toggle Color Theme", click: () => sendCommand("theme.toggle") },
          { label: "High Contrast", click: () => sendCommand("theme.highContrast") },
          { type: "separator" },
          { label: "Appearance: Zoom In", accelerator: "CmdOrCtrl+=", click: () => sendCommand("view.zoomIn") },
          { label: "Appearance: Zoom Out", accelerator: "CmdOrCtrl+-", click: () => sendCommand("view.zoomOut") },
          { label: "Appearance: Reset Zoom", accelerator: "CmdOrCtrl+0", click: () => sendCommand("view.zoomReset") },
          { role: "togglefullscreen", accelerator: "F11" },
          { label: "Zen Mode", accelerator: "CmdOrCtrl+K Z", click: () => sendCommand("view.zen") },
          { label: "Toggle Activity Bar", click: () => sendCommand("view.toggleActivityBar") },
          { type: "separator" },
          { label: "Split Editor Right", accelerator: "CmdOrCtrl+\\", click: () => sendCommand("view.splitRight") },
          { label: "Split Editor Down", click: () => sendCommand("view.splitDown") },
          { label: "Single Editor", click: () => sendCommand("view.unsplit") },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { label: "Undo", accelerator: "CmdOrCtrl+Z", click: () => sendCommand("edit.undo") },
          { label: "Redo", accelerator: "CmdOrCtrl+Shift+Z", click: () => sendCommand("edit.redo") },
          { type: "separator" },
          { label: "Find", accelerator: "CmdOrCtrl+F", click: () => sendCommand("edit.find") },
          { label: "Replace", accelerator: "CmdOrCtrl+H", click: () => sendCommand("edit.replace") },
          { label: "Find in Files", accelerator: "CmdOrCtrl+Shift+F", click: () => sendCommand("view.search") },
          { type: "separator" },
          { label: "Toggle Line Comment", accelerator: "CmdOrCtrl+/", click: () => sendCommand("edit.comment") },
          { label: "Format Document", accelerator: "Shift+Alt+F", click: () => sendCommand("edit.format") },
          { label: "Copy Line", accelerator: "Shift+Alt+Down", click: () => sendCommand("edit.copyLine") },
          { label: "Move Line Up", accelerator: "Alt+Up", click: () => sendCommand("edit.moveLineUp") },
          { label: "Move Line Down", accelerator: "Alt+Down", click: () => sendCommand("edit.moveLineDown") },
        ],
      },
      {
        label: "Selection",
        submenu: [
          { label: "Add Cursor Above", accelerator: "CmdOrCtrl+Alt+Up", click: () => sendCommand("selection.cursorAbove") },
          { label: "Add Cursor Below", accelerator: "CmdOrCtrl+Alt+Down", click: () => sendCommand("selection.cursorBelow") },
          { label: "Column Selection", click: () => sendCommand("selection.column") },
        ],
      },
      {
        label: "Go",
        submenu: [
          { label: "Quick Open", accelerator: "CmdOrCtrl+P", click: () => sendCommand("go.quickOpen") },
          { label: "Go to Line…", accelerator: "CmdOrCtrl+G", click: () => sendCommand("go.line") },
          { label: "Go to Symbol…", accelerator: "CmdOrCtrl+Shift+O", click: () => sendCommand("go.symbol") },
        ],
      },
      {
        label: "Run",
        submenu: [{ label: "Start Debugging", accelerator: "F5", click: () => sendCommand("run.debug") }],
      },
      {
        label: "Terminal",
        submenu: [{ label: "New Terminal", accelerator: "CmdOrCtrl+Shift+`", click: () => sendCommand("terminal.new") }],
      },
      { label: "Help", submenu: [{ label: "About Harbor", click: () => sendCommand("help.about") }] },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  function installIpc(): void {
    ipcMain.on("ui:get-theme", (event) => {
      event.returnValue = readUiPreference(dataDir).theme;
    });
    ipcMain.handle("ui:set-preference", (_event, preference: UiPreference) => {
      if (preference?.theme === "dark" || preference?.theme === "light") {
        writeUiPreference(dataDir, { theme: preference.theme });
      }
    });
    ipcMain.handle("runtime:get", () => {
      let token: string | null = null;
      try {
        const { readFileSync } = require("node:fs") as typeof import("node:fs");
        token = readFileSync(path.join(dataDir, "auth.token"), "utf8").trim() || null;
      } catch { /* not ready yet */ }
      return ({
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        backendUrl,
        dataDir,
        token,
        e2e: isE2E,
        versions: {
          electron: process.versions.electron ?? "",
          chrome: process.versions.chrome ?? "",
          node: process.versions.node ?? "",
        },
      });
    });
    ipcMain.handle("project:open", () =>
      projects.openFromDialog(mainWindow, isE2E ? process.env.HARBOR_E2E_ROOT ?? null : null),
    );
    ipcMain.handle("project:reopen", (_event, rootPath: string) => projects.reopen(rootPath));
    ipcMain.handle("project:close", (_event, rootId: string) => projects.close(rootId));
    ipcMain.handle("project:list-directory", (_event, rootId: string, relativePath: string) =>
      projects.list(rootId, relativePath),
    );
    ipcMain.handle("project:show-in-folder", (_event, rootId: string, relativePath: string) =>
      projects.showInFolder(rootId, relativePath),
    );
    ipcMain.handle(
      "project:copy-path",
      (_event, rootId: string, relativePath: string, which: "absolute" | "relative") =>
        projects.copyPath(rootId, relativePath, which),
    );
    ipcMain.handle("backend:request", (_event, request: BackendRequest) => backend.request(request));
    ipcMain.handle("backend:status", () => backend.status());
    ipcMain.handle("file:read", (_event, rootId: string, relativePath: string) =>
      readProjectFile(projects.rootPath(rootId), relativePath),
    );
    ipcMain.handle("file:write", (_event, rootId: string, relativePath: string, text: string) =>
      writeProjectFile(projects.rootPath(rootId), relativePath, text, history),
    );
    ipcMain.handle("file:create", (_event, rootId: string, relativePath: string, kind: "file" | "directory") =>
      createEntry(projects.rootPath(rootId), relativePath, kind),
    );
    ipcMain.handle(
      "file:rename",
      (_event, rootId: string, from: string, to: string, confirmed: boolean) =>
        renameEntry(projects.rootPath(rootId), from, to, confirmed, history),
    );
    ipcMain.handle("file:delete", (_event, rootId: string, relativePath: string, confirmed: boolean) =>
      deleteEntry(projects.rootPath(rootId), relativePath, confirmed, history),
    );
    ipcMain.handle("file:search", (_event, rootId: string, query: { query: string; regex?: boolean }) =>
      searchProject(projects.rootPath(rootId), query),
    );
    ipcMain.handle(
      "file:replace",
      (_event, rootId: string, query: { query: string; regex?: boolean }, replacement: string, confirmed: boolean) =>
        replaceInProject(projects.rootPath(rootId), query, replacement, confirmed, history).then((replaced) => ({ replaced })),
    );
    ipcMain.handle("file:snapshots", (_event, rootId: string, relativePath: string) =>
      history.list(projects.rootPath(rootId), relativePath),
    );
    ipcMain.handle("file:snapshot-read", async (_event, rootId: string, snapshotId: string) =>
      (await history.read(projects.rootPath(rootId), snapshotId)).text,
    );
    ipcMain.handle("file:snapshot-restore", async (_event, rootId: string, snapshotId: string) => {
      const root = projects.rootPath(rootId);
      const snap = await history.read(root, snapshotId);
      return writeProjectFile(root, snap.record.relativePath, snap.text, history);
    });
    ipcMain.handle("lsp:support", (_event, _rootId: string, relativePath: string) => languages.support(relativePath));
    ipcMain.handle("lsp:format", (_event, rootId: string, relativePath: string, text: string) =>
      languages.format(projects.rootPath(rootId), relativePath, text),
    );
    ipcMain.handle("lsp:definition", (_event, rootId: string, relativePath: string, line: number, column: number, text: string) =>
      languages.definition(projects.rootPath(rootId), relativePath, line, column, text),
    );
    ipcMain.handle("lsp:references", (_event, rootId: string, relativePath: string, line: number, column: number, text: string) =>
      languages.references(projects.rootPath(rootId), relativePath, line, column, text),
    );
    ipcMain.handle(
      "lsp:rename",
      (_event, rootId: string, relativePath: string, line: number, column: number, newName: string, text: string) =>
        languages.rename(projects.rootPath(rootId), relativePath, line, column, newName, text),
    );
    ipcMain.handle("lsp:hover", (_event, rootId: string, relativePath: string, line: number, column: number, text: string) =>
      languages.hover(projects.rootPath(rootId), relativePath, line, column, text),
    );
    ipcMain.handle("lsp:complete", (_event, rootId: string, relativePath: string, line: number, column: number, text: string) =>
      languages.complete(projects.rootPath(rootId), relativePath, line, column, text),
    );
    ipcMain.handle("lsp:diagnostics", (_event, rootId: string, relativePath: string, text: string) =>
      languages.diagnostics(projects.rootPath(rootId), relativePath, text),
    );
    ipcMain.handle("terminal:start", (_event, rootId: string, shellName?: string) =>
      terminals.start(
        projects.rootPath(rootId),
        (chunk) => broadcast("terminal:data", chunk),
        (event) => broadcast("terminal:exit", event),
        shellName,
      ),
    );
    ipcMain.handle("wizard:read", () => readWizard(dataDir));
    ipcMain.handle("wizard:write", (_event, value: { completed?: boolean; cloudNoticeAccepted?: boolean }) =>
      writeWizard(dataDir, value),
    );
    ipcMain.handle("machine:profile", () => machineProfile());
    ipcMain.handle("backend:restart", () => {
      backendProcess.restart();
      return { restarting: true };
    });
    ipcMain.handle("backend:open-logs", () => {
      const logDir = resolveLogDir(process.platform, app.getPath("appData"), dataDir);
      void shell.openPath(logDir);
      return { opened: true };
    });
    ipcMain.handle("cloud:catalog", () => ({ providers: CLOUD_PROVIDERS, models: CLOUD_MODELS, saved: cloudKeyProviders(dataDir) }));
    ipcMain.handle("cloud:save-key", (_event, provider: string, key: string) => {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("This system cannot store an API key safely. Cloud models stay off.");
      }
      saveCloudKey(dataDir, provider, key, (value) => safeStorage.encryptString(value));
      return { saved: provider };
    });
    ipcMain.handle("cloud:forget-key", (_event, provider: string) => {
      forgetCloudKey(dataDir, provider);
      return { saved: cloudKeyProviders(dataDir) };
    });
    ipcMain.handle("cloud:complete", (_event, modelId: string, prompt: string) => completeCloud(dataDir, modelId, prompt));
    ipcMain.handle("terminal:write", (_event, sessionId: string, data: string) => terminals.write(sessionId, data));
    ipcMain.handle("terminal:resize", (_event, sessionId: string, cols: number, rows: number) =>
      terminals.resize(sessionId, cols, rows),
    );
    ipcMain.handle("terminal:stop", (_event, sessionId: string) => terminals.stop(sessionId));
    const rootOf = (rootId: string) => projects.rootPath(rootId);
    ipcMain.handle("git:status", (_event, rootId: string) => gitStatus(rootOf(rootId)));
    ipcMain.handle("git:diff", (_event, rootId: string, relativePath: string, staged: boolean) =>
      gitDiff(rootOf(rootId), relativePath, staged),
    );
    ipcMain.handle("git:head", (_event, rootId: string, relativePath: string) => gitHeadFile(rootOf(rootId), relativePath));
    ipcMain.handle("git:stage", (_event, rootId: string, relativePath: string, stage: boolean) =>
      gitStage(rootOf(rootId), relativePath, stage),
    );
    ipcMain.handle("git:commit", (_event, rootId: string, message: string) => gitCommit(rootOf(rootId), message));
    ipcMain.handle("git:branches", (_event, rootId: string) => gitBranches(rootOf(rootId)));
    ipcMain.handle("git:branch", (_event, rootId: string, name: string) => gitCreateBranch(rootOf(rootId), name));
    ipcMain.handle("git:switch", (_event, rootId: string, name: string) => gitSwitch(rootOf(rootId), name));
    ipcMain.handle("git:log", (_event, rootId: string) => gitLog(rootOf(rootId)));
    ipcMain.handle("git:blame", (_event, rootId: string, relativePath: string) => gitBlame(rootOf(rootId), relativePath));
    ipcMain.handle("git:gutter", (_event, rootId: string, relativePath: string) => gitGutter(rootOf(rootId), relativePath));
    ipcMain.handle("git:pull", (_event, rootId: string, confirmed: boolean) => gitPull(rootOf(rootId), confirmed));
    ipcMain.handle("git:push", (_event, rootId: string, confirmed: boolean) => gitPush(rootOf(rootId), confirmed));
    ipcMain.handle("settings:read", () => readUserSettings(dataDir));
    ipcMain.handle("settings:write", (_event, settings: unknown) => writeUserSettings(dataDir, settings));
    ipcMain.handle("settings:workspace-read", (_event, rootId: string) => readWorkspaceSettings(projects.rootPath(rootId)));
    ipcMain.handle("settings:workspace-write", (_event, rootId: string, settings: unknown) =>
      writeWorkspaceSettings(projects.rootPath(rootId), settings),
    );
    ipcMain.handle("window:zoom", (_event, factor: number) => {
      const zoom = clampZoom(factor);
      mainWindow?.webContents.setZoomFactor(zoom);
      const settings = readUserSettings(dataDir);
      writeUserSettings(dataDir, { ...settings, zoomFactor: zoom });
      return zoom;
    });
    ipcMain.handle("project:files", (_event, rootId: string) => listProjectFiles(projects.rootPath(rootId)));
    const debugging = new DebugSession();
    ipcMain.handle("debug:start", async (_event, launch: { rootId: string; type: "python" | "node"; program: string; breakpoints: Array<{ path: string; line: number }> }) => {
      const root = rootOf(launch.rootId);
      await resolveContained(root, launch.program);
      for (const point of launch.breakpoints) {
        await resolveContained(root, point.path);
      }
      const snapshot = await debugging.start({
        root,
        type: launch.type,
        program: launch.program,
        breakpoints: launch.breakpoints,
      });
      broadcast("debug:event", snapshot);
      return snapshot;
    });
    ipcMain.handle("debug:action", async (_event, action: "continue" | "next" | "stepIn" | "stepOut" | "stop") => {
      if (action === "stop") {
        debugging.stop();
        const snapshot = { status: "exited" as const, message: "stopped", stack: [], variables: [], watch: [], console: [] };
        broadcast("debug:event", snapshot);
        return snapshot;
      }
      const snapshot = await debugging.action(action);
      broadcast("debug:event", snapshot);
      return snapshot;
    });
    ipcMain.handle("debug:evaluate", async (_event, expression: string) => {
      const snapshot = await debugging.evaluate(expression);
      broadcast("debug:event", snapshot);
      return snapshot;
    });
    ipcMain.handle("debug:watch", async (_event, expressions: string[]) => {
      debugging.setWatches(expressions);
      const snapshot = await debugging.evaluate(expressions[0] ?? "");
      broadcast("debug:event", snapshot);
      return snapshot;
    });
  }

  app.on("second-instance", () => {
    if (!mainWindow) {
      return;
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
  });

  app
    .whenReady()
    .then(() => {
      assertLoopbackBackendUrl(backendUrl, allowRemote);
      installIpc();
      installMenu();
      installContentSecurityPolicy();
      createWindow();
      backend.start();
      logger.info(`Harbor desktop ready. Service ${backendUrl}`);
      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createWindow();
        }
      });
    })
    .catch((error: unknown) => {
      logger.error(error instanceof Error ? error.message : "Harbor failed to start.");
      app.quit();
    });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", () => {
    backend.stop();
    backendProcess.stop();
    terminals.stopAll();
    languages.stopAll();
    void projects.closeAll();
  });
}

function machineProfile(): { ramBytes: number; tier: "low" | "mid" | "high"; gpu: string | null } {
  const ramBytes = os.totalmem();
  const gib = 1024 ** 3;
  const tier = ramBytes <= 12 * gib ? "low" : ramBytes <= 24 * gib ? "mid" : "high";
  let gpu: string | null = null;
  try {
    const text = execFileSync("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader"], {
      encoding: "utf8",
      timeout: 1500,
    }).trim();
    gpu = text.split("\n")[0] || null;
  } catch {
    // nvidia-smi not available or failed — not an error
    gpu = null;
  }
  return { ramBytes, tier, gpu };
}

function installContentSecurityPolicy(): void {
  const dev = Boolean(process.env.ELECTRON_RENDERER_URL);
  const policy = [
    "default-src 'self'",
    dev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    dev
      ? "connect-src 'self' http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*"
      : "connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*",
    "worker-src 'self' blob:",
  ].join("; ");
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [policy],
      },
    });
  });
}
