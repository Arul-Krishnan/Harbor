import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export interface BackendLaunch {
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

export function bundledBackendCommand(resourcesPath: string, platform: NodeJS.Platform): BackendLaunch | null {
  const executable = platform === "win32" ? "harbor-backend.exe" : "harbor-backend";
  const command = path.join(resourcesPath, "backend", executable);
  if (!existsSync(command)) {
    return null;
  }
  return { command, args: [], cwd: path.dirname(command) };
}

export function windowsPythonCommand(resourcesPath: string): BackendLaunch | null {
  const python = path.join(resourcesPath, "windows-python", "python.exe");
  const source = path.join(resourcesPath, "backend-src", "src");
  if (!existsSync(python) || !existsSync(source)) {
    return null;
  }
  return {
    command: python,
    args: ["-m", "harbor_backend"],
    cwd: path.join(resourcesPath, "backend-src"),
    env: { PYTHONPATH: source },
  };
}

export function venvBackendCommand(
  resourcesPath: string,
  dataDir: string,
  platform: NodeJS.Platform,
): BackendLaunch | null {
  const python =
    platform === "win32"
      ? path.join(dataDir, "venv", "Scripts", "python.exe")
      : path.join(dataDir, "venv", "bin", "python");
  const source = path.join(resourcesPath, "backend-src", "src");
  if (!existsSync(python) || !existsSync(source)) {
    return null;
  }
  return {
    command: python,
    args: ["-m", "harbor_backend"],
    cwd: path.join(resourcesPath, "backend-src"),
    env: { PYTHONPATH: source },
  };
}

/** Run setup-backend.ps1 to create a venv in dataDir. Returns true on success. */
function runSetupScript(resourcesPath: string, dataDir: string, log: (line: string) => void): boolean {
  const script = path.join(resourcesPath, "setup", "setup-backend.ps1");
  if (!existsSync(script)) {
    log("Setup script not found at " + script);
    return false;
  }
  log("Running first-time backend setup (this takes ~30 s)…");
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script],
    {
      env: { ...process.env, HARBOR_DATA_DIR: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 300_000,
    },
  );
  const out = (result.stdout?.toString("utf8") ?? "").trim();
  const err = (result.stderr?.toString("utf8") ?? "").trim();
  if (out) log(out);
  if (err) log(err);
  if (result.status !== 0) {
    log(`Setup script exited with code ${result.status ?? "null"}.`);
    return false;
  }
  log("Backend setup complete.");
  return true;
}

/** Verify the bundled Python can import uvicorn (i.e. deps are installed). */
function bundledPythonHasDeps(resourcesPath: string): boolean {
  const python = path.join(resourcesPath, "windows-python", "python.exe");
  if (!existsSync(python)) return false;
  const result = spawnSync(python, ["-c", "import uvicorn, fastapi, harbor_backend"], {
    stdio: "ignore",
    timeout: 10_000,
    env: {
      ...process.env,
      PYTHONPATH: path.join(resourcesPath, "backend-src", "src"),
    },
  });
  return result.status === 0;
}

export interface BackendManager {
  process: ChildProcess | null;
  restart: () => void;
  stop: () => void;
}

export function startLocalBackend(options: {
  resourcesPath: string;
  dataDir: string;
  platform: NodeJS.Platform;
  packaged: boolean;
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
  onExit?: (code: number | null) => void;
}): BackendManager {
  let child: ChildProcess | null = null;
  let stopped = false;
  let restartCount = 0;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;

  function resolveLaunch(): BackendLaunch | null {
    if (!options.packaged || options.env.HARBOR_BACKEND_URL) {
      return null;
    }
    // 1. Frozen binary (Linux AppImage)
    const frozen = bundledBackendCommand(options.resourcesPath, options.platform);
    if (frozen) return frozen;

    // 2. Bundled Python (Windows installer) — check deps are installed
    if (options.platform === "win32") {
      if (bundledPythonHasDeps(options.resourcesPath)) {
        const cmd = windowsPythonCommand(options.resourcesPath);
        if (cmd) return cmd;
      } else {
        options.log(
          "Bundled Python is missing Harbor dependencies. Running first-time setup…",
        );
        const ok = runSetupScript(options.resourcesPath, options.dataDir, options.log);
        if (ok) {
          // After setup, prefer the venv that setup-backend.ps1 created
          const venv = venvBackendCommand(options.resourcesPath, options.dataDir, options.platform);
          if (venv) return venv;
        }
        // Fall through to venv check below
      }
    }

    // 3. User-created venv in dataDir (from setup-backend.ps1 / setup-backend.sh)
    const venv = venvBackendCommand(options.resourcesPath, options.dataDir, options.platform);
    if (venv) return venv;

    options.log(
      "No backend found. Open a terminal and run the setup script in resources/setup, then restart Harbor.",
    );
    return null;
  }

  function spawn_(): void {
    if (stopped) return;
    const launch = resolveLaunch();
    if (!launch) return;

    mkdirSync(path.join(options.dataDir, "logs"), { recursive: true });

    child = spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      env: {
        ...options.env,
        ...(launch.env ?? {}),
        HARBOR_HOST: "127.0.0.1",
        HARBOR_DATA_DIR: options.dataDir,
        PYTHONPATH: launch.env?.PYTHONPATH ?? options.env.PYTHONPATH ?? "",
      },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      options.log(chunk.toString("utf8").trim());
    });

    options.log(`Started local API ${launch.command} (pid ${child.pid ?? "?"}).`);

    child.on("exit", (code) => {
      options.log(`Local API exited with code ${code ?? "null"}.`);
      options.onExit?.(code);
      child = null;
      if (!stopped) {
        scheduleRestart(code);
      }
    });
  }

  function scheduleRestart(exitCode: number | null): void {
    if (stopped) return;
    // Don't restart on clean exit (code 0) or explicit kill (null)
    if (exitCode === 0) return;
    restartCount++;
    // Exponential backoff: 2s, 4s, 8s, 16s, max 30s
    const delay = Math.min(2000 * Math.pow(2, restartCount - 1), 30_000);
    options.log(`Restarting backend in ${Math.round(delay / 1000)} s (attempt ${restartCount})…`);
    restartTimer = setTimeout(() => {
      if (!stopped) spawn_();
    }, delay);
  }

  function restart(): void {
    restartCount = 0;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (child) {
      child.kill();
      child = null;
    }
    spawn_();
  }

  function stop(): void {
    stopped = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (child) {
      child.kill();
      child = null;
    }
  }

  spawn_();

  return {
    get process() { return child; },
    restart,
    stop,
  };
}
