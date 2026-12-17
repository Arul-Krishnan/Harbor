import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const python =
  process.platform === "win32"
    ? path.join(root, "apps/backend/.venv/Scripts/python.exe")
    : path.join(root, "apps/backend/.venv/bin/python");

if (!existsSync(python)) {
  console.error("Backend environment is missing. Run: node scripts/setup.mjs");
  process.exit(1);
}

const backend = spawn(
  python,
  ["-m", "uvicorn", "harbor_backend.main:create_runtime_app", "--factory", "--host", "127.0.0.1", "--port", "8765"],
  {
    cwd: path.join(root, "apps/backend"),
    stdio: "inherit",
    env: process.env,
  },
);
const desktop = spawn("pnpm", ["--filter", "@harbor/desktop", "dev"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, HARBOR_BACKEND_URL: "http://127.0.0.1:8765" },
});

function stop() {
  backend.kill();
  desktop.kill();
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
backend.on("exit", (code) => {
  if (code) desktop.kill();
});
desktop.on("exit", (code) => {
  backend.kill();
  process.exit(code ?? 0);
});
