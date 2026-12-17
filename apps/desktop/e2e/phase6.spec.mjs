import { createRequire } from "node:module";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import net from "node:net";
import { _electron as electron, expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const shots = "/opt/cursor/artifacts";
const python = path.join(repoRoot, "apps/backend/.venv/bin/python");

test("plans the notes sample and waits before applying a patch", async () => {
  const dataDir = path.join("/tmp", `harbor-phase6-${Date.now()}`);
  const projectDir = path.join(dataDir, "notes-api");
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(repoRoot, "samples/notes-api"), projectDir, { recursive: true });
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({
      executablePath: require("electron"),
      args: [path.join(desktopRoot, "out/main/index.js")],
      cwd: desktopRoot,
      env: {
        ...env,
        HARBOR_E2E: "1",
        HARBOR_DATA_DIR: dataDir,
        HARBOR_BACKEND_URL: `http://127.0.0.1:${port}`,
        HARBOR_E2E_ROOT: projectDir,
      },
    });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId("open-folder-button").click();
    await expect(page.getByTestId("file-tree")).toBeVisible();
    await page.getByTestId("activity-agents").click();
    await page.getByRole("button", { name: "Plan the open folder" }).click();
    await expect(page.getByTestId("workflow-status")).toContainText("waiting-approval");
    await expect(page.getByTestId("workflow-status")).toContainText("backend agent cannot approve");
    await expect(page.getByTestId("workflow-plan")).toContainText("Keep the notes API");
    await expect(page.getByTestId("workflow-design")).toContainText("One FastAPI");
    await expect(page.getByTestId("workflow-patch")).toContainText("--- a/README.md");
    await page.screenshot({ path: path.join(shots, "phase6-01-approval.png") });
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByTestId("workflow-status")).toHaveText("succeeded");
    await page.screenshot({ path: path.join(shots, "phase6-02-succeeded.png") });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

function startBackend(dataDir, port) {
  return spawn(
    python,
    ["-m", "uvicorn", "harbor_backend.main:create_runtime_app", "--factory", "--host", "127.0.0.1", "--port", String(port)],
    {
      cwd: path.join(repoRoot, "apps/backend"),
      env: {
        ...process.env,
        HARBOR_DATA_DIR: dataDir,
        HARBOR_HOST: "127.0.0.1",
        HARBOR_PORT: String(port),
        HARBOR_TOKEN: "e2e-token",
        HARBOR_PROVIDER: "fake",
        HARBOR_LOG_LEVEL: "WARNING",
      },
      stdio: "pipe",
    },
  );
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Could not reserve a port."));
        return;
      }
      server.close(() => resolve(address.port));
    });
  });
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/v1/health`, { headers: { Authorization: "Bearer e2e-token" } });
      if (response.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Harbor backend did not become ready");
}
