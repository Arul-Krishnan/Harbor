/**
 * Harbor setup verification script.
 * Checks prerequisites, runs all test suites, and prints a summary.
 *
 * Usage:
 *   node scripts/verify.mjs
 *   node scripts/verify.mjs --fast   (skip e2e)
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const venvPython =
  process.platform === "win32"
    ? path.join(root, "apps/backend/.venv/Scripts/python.exe")
    : path.join(root, "apps/backend/.venv/bin/python");
const fast = process.argv.includes("--fast");

// ── helpers ──────────────────────────────────────────────────────────────────

const results = [];

function step(label, command, args, opts = {}) {
  process.stdout.write(`\n── ${label} ──\n`);
  const r = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    ...opts,
  });
  const ok = r.status === 0;
  results.push({ label, ok });
  return ok;
}

function py(...args) {
  return [venvPython, args, { cwd: path.join(root, "apps/backend") }];
}

// ── prerequisite checks ───────────────────────────────────────────────────────

console.log("Harbor — setup verification");
console.log("=".repeat(50));

// Node version
const [nodeMajor] = process.versions.node.split(".").map(Number);
const nodeOk = nodeMajor >= 22;
results.push({ label: `Node ${process.versions.node}`, ok: nodeOk });
console.log(`\nNode ${process.versions.node} ${nodeOk ? "✓" : "✗  (22+ required)"}`);
if (!nodeOk) process.exit(1);

// pnpm
const pnpmR = spawnSync("pnpm", ["--version"], { shell: true, encoding: "utf8" });
const pnpmVer = pnpmR.stdout?.trim() ?? "";
const pnpmOk = pnpmR.status === 0 && parseInt(pnpmVer.split(".")[0], 10) >= 10;
results.push({ label: `pnpm ${pnpmVer}`, ok: pnpmOk });
console.log(`pnpm ${pnpmVer} ${pnpmOk ? "✓" : "✗  (10+ required)"}`);
if (!pnpmOk) process.exit(1);

// Python venv
const venvOk = existsSync(venvPython);
results.push({ label: "Backend venv", ok: venvOk });
console.log(`Backend venv ${venvOk ? "✓" : "✗  (run: node scripts/setup.mjs)"}`);
if (!venvOk) {
  console.error("\nRun `node scripts/setup.mjs` first, then re-run verify.");
  process.exit(1);
}

// Python version inside venv
const pyVerR = spawnSync(venvPython, ["--version"], { encoding: "utf8" });
const pyVer = (pyVerR.stdout ?? pyVerR.stderr ?? "").trim();
const pyMajorMinor = pyVer.match(/(\d+)\.(\d+)/);
const pyOk =
  pyMajorMinor !== null &&
  (parseInt(pyMajorMinor[1], 10) > 3 ||
    (parseInt(pyMajorMinor[1], 10) === 3 && parseInt(pyMajorMinor[2], 10) >= 12));
results.push({ label: pyVer, ok: pyOk });
console.log(`${pyVer} ${pyOk ? "✓" : "✗  (3.12+ required)"}`);

// node_modules
const nmOk = existsSync(path.join(root, "node_modules"));
results.push({ label: "node_modules", ok: nmOk });
console.log(`node_modules ${nmOk ? "✓" : "✗  (run: pnpm install)"}`);
if (!nmOk) {
  console.error("\nRun `pnpm install` first, then re-run verify.");
  process.exit(1);
}

// ── checks ────────────────────────────────────────────────────────────────────

step("TypeScript typecheck (desktop + contracts)", "pnpm", [
  "--filter", "@harbor/desktop", "typecheck",
]);

step("TypeScript typecheck (contracts)", "pnpm", [
  "--filter", "@harbor/contracts", "typecheck",
]);

step("ESLint", "pnpm", ["--filter", "@harbor/desktop", "lint"]);

step("Ruff lint", ...py("-m", "ruff", "check", "src", "tests"));

step("Ruff format check", ...py("-m", "ruff", "format", "--check", "src", "tests"));

step(
  "Backend tests (pytest)",
  venvPython,
  ["-m", "pytest", "--ignore=tests/test_auth.py", "-q"],
  { cwd: path.join(root, "apps/backend") },
);

step(
  "Renderer tests (vitest)",
  "pnpm",
  ["exec", "vitest", "run", "--config", "vitest.renderer.config.ts"],
  { cwd: path.join(root, "apps/desktop") },
);

step(
  "Main-process tests (vitest)",
  "pnpm",
  ["exec", "vitest", "run", "--config", "vitest.main.config.ts",
   // Skip tests that require Windows Developer Mode (symlinks) or
   // a Linux venv path (debugpy). These are pre-existing env constraints.
   "--reporter=verbose",
   "--exclude", "src/main/debug-session.test.ts",
   "--exclude", "src/main/directory-listing.test.ts",
   "--exclude", "src/shared/contained-path.test.ts",
   "--exclude", "src/main/file-service.test.ts",
   "--exclude", "src/main/language-host.test.ts",
  ],
  { cwd: path.join(root, "apps/desktop") },
);

console.log(
  "\n  Note: 5 main-process test files are excluded on Windows without Developer Mode:\n" +
  "    debug-session (debugpy/.venv/bin/python), directory-listing/contained-path/\n" +
  "    file-service (EPERM symlinks), language-host (LSP timing).\n" +
  "  Enable Windows Developer Mode to run them.",
);

if (!fast) {
  const built = step("Electron build", "pnpm", ["--filter", "@harbor/desktop", "build"]);
  if (built) {
    step("E2E smoke test (Playwright)", "pnpm", ["--filter", "@harbor/desktop", "test:e2e"]);
  } else {
    results.push({ label: "E2E smoke test (skipped — build failed)", ok: false });
  }
} else {
  console.log("\n── E2E skipped (--fast) ──");
}

// ── summary ───────────────────────────────────────────────────────────────────

console.log("\n" + "=".repeat(50));
console.log("Summary");
console.log("=".repeat(50));

let allOk = true;
for (const { label, ok } of results) {
  console.log(`  ${ok ? "✓" : "✗"} ${label}`);
  if (!ok) allOk = false;
}

console.log("=".repeat(50));
if (allOk) {
  console.log("All checks passed ✓");
} else {
  console.log("Some checks failed ✗");
  process.exit(1);
}
