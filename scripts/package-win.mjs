/**
 * Harbor Windows build script.
 * Produces:
 *   apps/desktop/release/harbor-0.5.0-windows-setup.exe
 *   apps/desktop/release/harbor-0.5.0-windows-portable.zip
 *
 * Usage:
 *   pnpm package:win
 *   set HARBOR_WIN_PYTHON=C:\Python312 && pnpm package:win
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktop = path.join(root, "apps/desktop");
const backend = path.join(root, "apps/backend");
const res     = path.join(desktop, "resources");

// ── helpers ───────────────────────────────────────────────────────────────────

let stepStart = 0;

function step(label) {
  stepStart = Date.now();
  console.log(`\n── ${label} ${"─".repeat(Math.max(0, 60 - label.length))}`);
}

function done() {
  console.log(`   ✓ done (${((Date.now() - stepStart) / 1000).toFixed(1)}s)`);
}

function run(cmd, args, cwd = root, extraEnv = {}) {
  console.log(`   $ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: true, env: { ...process.env, ...extraEnv } });
  if (r.status !== 0) {
    console.error(`\n✗ Command failed (exit ${r.status ?? "null"}): ${cmd} ${args.join(" ")}`);
    process.exit(r.status ?? 1);
  }
}

function checkPrereqs() {
  step("Checking prerequisites");

  const [nodeMajor] = process.versions.node.split(".").map(Number);
  if (nodeMajor < 22) {
    console.error(`✗ Node 22+ required, found ${process.versions.node}`);
    process.exit(1);
  }
  console.log(`   Node ${process.versions.node} ✓`);

  const pnpmR = spawnSync("pnpm", ["--version"], { shell: true, encoding: "utf8" });
  if (pnpmR.status !== 0) {
    console.error("✗ pnpm not found — run: npm install -g pnpm");
    process.exit(1);
  }
  const pnpmVer = pnpmR.stdout.trim();
  if (parseInt(pnpmVer.split(".")[0], 10) < 10) {
    console.error(`✗ pnpm 10+ required, found ${pnpmVer}`);
    process.exit(1);
  }
  console.log(`   pnpm ${pnpmVer} ✓`);

  const venvPy = path.join(backend, ".venv/Scripts/python.exe");
  if (!existsSync(venvPy)) {
    console.error(
      "✗ Backend venv missing. Run first:\n" +
      "    node scripts/setup.mjs",
    );
    process.exit(1);
  }
  console.log(`   venv ${venvPy} ✓`);

  done();
}

function resolveWinPython() {
  if (process.env.HARBOR_WIN_PYTHON) {
    const p = process.env.HARBOR_WIN_PYTHON;
    if (!existsSync(path.join(p, "python.exe"))) {
      console.error(`✗ HARBOR_WIN_PYTHON="${p}" has no python.exe`);
      process.exit(1);
    }
    return p;
  }

  for (const [cmd, args] of [
    ["py",        ["-3.12", "-c", "import sys;print(sys.base_prefix)"]],
    ["python",    ["-c",          "import sys;print(sys.base_prefix)"]],
    ["python3",   ["-c",          "import sys;print(sys.base_prefix)"]],
    ["python3.12",["-c",          "import sys;print(sys.base_prefix)"]],
  ]) {
    const r = spawnSync(cmd, args, { shell: true, encoding: "utf8", windowsHide: true });
    if (r.status === 0 && r.stdout?.trim()) {
      const p = r.stdout.trim();
      if (existsSync(path.join(p, "python.exe"))) return p;
    }
  }

  for (const p of [
    path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Python", "Python312"),
    "C:\\Python312",
    "C:\\Program Files\\Python312",
    "C:\\Program Files (x86)\\Python312",
  ]) {
    if (p && existsSync(path.join(p, "python.exe"))) return p;
  }

  console.error(
    "✗ Python 3.12 not found.\n" +
    "  Set HARBOR_WIN_PYTHON=<path> or ensure py/python is on PATH.",
  );
  process.exit(1);
}

function copyNodePtyPrebuilds() {
  const require = createRequire(path.join(desktop, "package.json"));
  const ptyPkg  = path.dirname(require.resolve("node-pty/package.json"));
  const src     = path.join(ptyPkg, "prebuilds/win32-x64");
  const dst     = path.join(ptyPkg, "build/Release");

  if (!existsSync(src)) {
    console.warn("   ⚠ node-pty prebuilds/win32-x64 not found — relying on existing build/Release");
    return;
  }

  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    try {
      entry.isDirectory() ? cpSync(s, d, { recursive: true }) : cpSync(s, d);
    } catch {
      if (!existsSync(d)) throw new Error(`Failed to copy ${entry.name} and destination missing`);
      console.warn(`   ⚠ Skipped locked file (already present): ${entry.name}`);
    }
  }
  console.log(`   node-pty prebuilds → ${dst} ✓`);
}

// ── main ──────────────────────────────────────────────────────────────────────

const buildStart = Date.now();
let resourcesCopied = false;

checkPrereqs();

// 1. pnpm install
step("pnpm install");
run("pnpm", ["install"]);
done();

// 2. node-pty prebuilds
step("node-pty prebuilds");
copyNodePtyPrebuilds();
done();

// 3. Renderer + main build
step("electron-vite build");
run("pnpm", ["--filter", "@harbor/desktop", "build"]);
done();

// 4. Stage resources
step("Staging resources");

rmSync(path.join(res, "backend"),        { recursive: true, force: true });
rmSync(path.join(res, "backend-src"),    { recursive: true, force: true });
rmSync(path.join(res, "windows-python"), { recursive: true, force: true });

mkdirSync(path.join(res, "backend"), { recursive: true });

cpSync(backend, path.join(res, "backend-src"), {
  recursive: true,
  filter: (src) => {
    const rel = path.relative(backend, src);
    return !rel.split(path.sep).some((p) =>
      [".venv", "dist", "build", "__pycache__", ".pytest_cache", ".ruff_cache"].includes(p) ||
      p.endsWith(".egg-info"),
    );
  },
});

const winPySrc = resolveWinPython();
console.log(`   Python source: ${winPySrc}`);
cpSync(winPySrc, path.join(res, "windows-python"), { recursive: true });

resourcesCopied = true;
done();

// 5. Install backend deps into bundled Python
step("Installing backend deps into bundled Python");
const bundledPy = path.join(res, "windows-python", "python.exe");
run(bundledPy, ["-m", "pip", "install", "--quiet", "--no-warn-script-location",
  "-e", path.join(res, "backend-src")]);

// Verify
const check = spawnSync(bundledPy, ["-c", "import uvicorn, fastapi, harbor_backend, langgraph"], {
  stdio: "pipe",
  env: { ...process.env, PYTHONPATH: path.join(res, "backend-src", "src") },
});
if (check.status !== 0) {
  console.error("✗ Bundled Python dep check failed:\n" + check.stderr?.toString());
  process.exit(1);
}
console.log("   uvicorn + fastapi + harbor_backend + langgraph ✓");
done();

// 6. electron-builder
// CSC_IDENTITY_AUTO_DISCOVERY=false  — skip code-signing (no cert in CI)
// ELECTRON_BUILDER_OFFLINE=true      — skip timestamp server calls
// The winCodeSign-2.6.0 stub archive must be pre-seeded in the electron-builder
// cache (%LOCALAPPDATA%\electron-builder\Cache\winCodeSign-2.6.0\) when GitHub
// is unreachable. Run scripts/seed-wcs-cache.mjs once on a machine with network.
step("electron-builder --win --x64");
run(
  "pnpm",
  ["exec", "electron-builder",
    "--config", path.join(desktop, "electron-builder.win.yml"),
    "--win", "--x64", "--publish", "never"],
  desktop,
  { CSC_IDENTITY_AUTO_DISCOVERY: "false", ELECTRON_BUILDER_OFFLINE: "true" },
);
done();

// 7. Cleanup staged resources
step("Cleanup");
rmSync(path.join(res, "backend"),        { recursive: true, force: true });
rmSync(path.join(res, "backend-src"),    { recursive: true, force: true });
rmSync(path.join(res, "windows-python"), { recursive: true, force: true });
done();

const elapsed = ((Date.now() - buildStart) / 1000).toFixed(0);
console.log(`\n✓ Build complete in ${elapsed}s`);
console.log(`  ${path.join(desktop, "release", "harbor-0.5.0-windows-setup.exe")}`);
console.log(`  ${path.join(desktop, "release", "harbor-0.5.0-windows-portable.zip")}\n`);
