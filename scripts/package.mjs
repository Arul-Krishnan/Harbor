import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktop = path.join(root, "apps/desktop");
const backend = path.join(root, "apps/backend");
const python = path.join(backend, ".venv/bin/python");
const resources = path.join(desktop, "resources");

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

rebuildPty();
run("pnpm", ["--filter", "@harbor/desktop", "build"], root);

function rebuildPty() {
  const require = createRequire(path.join(desktop, "package.json"));
  const ptyDir = path.dirname(require.resolve("node-pty/package.json"));
  const electronVersion = require("electron/package.json").version;
  const gypDir = readdirSync(path.join(root, "node_modules/.pnpm")).find((name) => name.startsWith("node-gyp@"));
  if (!gypDir) {
    throw new Error("node-gyp is not installed.");
  }
  const nodeGyp = path.join(root, "node_modules/.pnpm", gypDir, "node_modules/node-gyp/bin/node-gyp.js");
  const result = spawnSync(process.execPath, [nodeGyp, "rebuild"], {
    cwd: ptyDir,
    stdio: "inherit",
    env: {
      ...process.env,
      npm_config_runtime: "electron",
      npm_config_target: electronVersion,
      npm_config_disturl: "https://electronjs.org/headers",
      npm_config_arch: "x64",
      npm_config_build_from_source: "true",
    },
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
run(python, ["-m", "PyInstaller", "--noconfirm", "--clean", "harbor-backend.spec"], backend);

rmSync(path.join(resources, "backend"), { recursive: true, force: true });
rmSync(path.join(resources, "backend-src"), { recursive: true, force: true });
mkdirSync(path.join(resources, "setup"), { recursive: true });
cpSync(path.join(backend, "dist/harbor-backend"), path.join(resources, "backend"), { recursive: true });
cpSync(backend, path.join(resources, "backend-src"), {
  recursive: true,
  filter: (source) => {
    const relative = path.relative(backend, source);
    return !relative.split(path.sep).some((part) =>
      [".venv", "dist", "build", "__pycache__", ".pytest_cache", ".ruff_cache"].includes(part) ||
      part.endsWith(".egg-info"),
    );
  },
});
cpSync(path.join(root, "scripts/setup-backend.sh"), path.join(resources, "setup/setup-backend.sh"));
cpSync(path.join(root, "scripts/setup-backend.ps1"), path.join(resources, "setup/setup-backend.ps1"));

run("pnpm", ["exec", "electron-builder", "--linux", "AppImage", "--x64", "--publish", "never"], desktop);
const linuxBackend = path.join(resources, "backend");
const parked = path.join(resources, "backend.linux-only");
rmSync(parked, { recursive: true, force: true });
cpSync(linuxBackend, parked, { recursive: true });
rmSync(linuxBackend, { recursive: true, force: true });
mkdirSync(linuxBackend, { recursive: true });
try {
  const winPython = process.env.HARBOR_WIN_PYTHON;
  if (winPython) {
    rmSync(path.join(resources, "windows-python"), { recursive: true, force: true });
    cpSync(winPython, path.join(resources, "windows-python"), { recursive: true });
  }
  const ptyDir = path.dirname(createRequire(path.join(desktop, "package.json")).resolve("node-pty/package.json"));
  rmSync(path.join(ptyDir, "build"), { recursive: true, force: true });
  const winConfig = path.join(desktop, "electron-builder.win.yml");
  const nsis = spawnSync(
    "pnpm",
    ["exec", "electron-builder", "--config", winConfig, "--win", "--x64", "--publish", "never"],
    { cwd: desktop, stdio: "inherit" },
  );
  if (nsis.status !== 0) {
    console.log("The Windows installer build did not succeed. The portable zip remains if it was written.");
  }
} finally {
  rmSync(path.join(resources, "windows-python"), { recursive: true, force: true });
  rmSync(linuxBackend, { recursive: true, force: true });
  cpSync(parked, linuxBackend, { recursive: true });
  rmSync(parked, { recursive: true, force: true });
}
console.log(`Packages are in ${path.join(desktop, "release")}`);
