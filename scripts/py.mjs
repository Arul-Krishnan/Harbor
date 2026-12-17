import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const python =
  process.platform === "win32"
    ? path.join(root, "apps/backend/.venv/Scripts/python.exe")
    : path.join(root, "apps/backend/.venv/bin/python");

const result = spawnSync(python, process.argv.slice(2), {
  cwd: path.join(root, "apps/backend"),
  stdio: "inherit",
});
process.exit(result.status ?? 1);
