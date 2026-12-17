import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: isWin, ...opts });
  if (r.status !== 0) {
    console.error(`\nFailed: ${cmd} ${args.join(" ")} (exit ${r.status ?? "null"})`);
    process.exit(r.status ?? 1);
  }
}

function checkVersion(cmd, args, minMajor, minMinor, label) {
  const r = spawnSync(cmd, args, { shell: isWin });
  if (r.status !== 0 || !r.stdout) {
    console.error(`\n✗ ${label} not found. Install ${label} ${minMajor}.${minMinor}+ and retry.`);
    process.exit(1);
  }
  const [major, minor] = r.stdout.toString().trim().split(".").map(Number);
  if (major < minMajor || (major === minMajor && minor < minMinor)) {
    console.error(`\n✗ ${label} ${major}.${minor} is too old. Need ${minMajor}.${minMinor}+.`);
    process.exit(1);
  }
  console.log(`✓ ${label} ${major}.${minor}`);
}

// ── 1. Version gates ──────────────────────────────────────────────────────────
console.log("── Checking prerequisites ───────────────────────────────────────");
checkVersion("node", ["--version"], 22, 0, "Node.js");  // prints vX.Y.Z; split still works
checkVersion("pnpm", ["--version"], 10, 0, "pnpm");

const pyLauncher = isWin ? "py" : "python3";
const pyArgs    = isWin ? ["-3.12", "--version"] : ["--version"];
checkVersion(pyLauncher, pyArgs, 3, 12, "Python");

// ── 2. Python venv ────────────────────────────────────────────────────────────
console.log("\n── Setting up Python virtualenv ─────────────────────────────────");
const venv   = path.join(root, "apps/backend/.venv");
const python = isWin
  ? path.join(venv, "Scripts/python.exe")
  : path.join(venv, "bin/python");

if (!existsSync(python)) {
  const venvArgs = isWin
    ? ["-3.12", "-m", "venv", venv]
    : ["-m", "venv", venv];
  run(pyLauncher, venvArgs);
} else {
  console.log("✓ venv already exists");
}

run(python, ["-m", "pip", "install", "--quiet", "--upgrade", "pip"]);
run(python, ["-m", "pip", "install", "-e", ".[dev]"], {
  cwd: path.join(root, "apps/backend"),
});

// ── 3. Verify langgraph installed (agent dep) ─────────────────────────────────
console.log("\n── Verifying agent dependencies ─────────────────────────────────");
const lgCheck = spawnSync(
  python,
  ["-c", "import langgraph; print(langgraph.__version__)"],
  { shell: false }
);
if (lgCheck.status !== 0) {
  console.error("✗ langgraph not importable after install — check pyproject.toml");
  process.exit(1);
}
console.log(`✓ langgraph ${lgCheck.stdout.toString().trim()}`);

// ── 4. Node packages ──────────────────────────────────────────────────────────
console.log("\n── Installing Node packages ──────────────────────────────────────");
run("pnpm", ["install"], { cwd: root });

console.log("\n✓ Setup complete. Run: node scripts/dev.mjs\n");
