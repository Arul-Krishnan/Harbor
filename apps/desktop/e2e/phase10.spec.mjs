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

test("runs pytest, explains the failure, exports a report, and states isolation", async () => {
  const dataDir = path.join("/tmp", `harbor-phase10-${Date.now()}`);
  const projectDir = path.join(dataDir, "failing-check");
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(repoRoot, "samples/failing-check"), projectDir, { recursive: true });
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
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByTestId("open-folder-button").click();
    await expect(page.getByTestId("file-tree")).toBeVisible();
    await page.getByTestId("activity-index").click();
    await page.getByRole("button", { name: "Run pytest" }).click();
    await expect(page.getByTestId("test-results")).toContainText("failed");
    await expect(page.getByTestId("test-results")).toContainText("test_restart_keeps_notes");
    await expect(page.getByTestId("rca-result")).toContainText("finding-1");
    await page.screenshot({ path: path.join(shots, "phase10-01-rca.png") });
    await page.getByRole("button", { name: "Export HTML report" }).click();
    await expect(page.getByTestId("report-status")).toHaveText("html report");
    await page.screenshot({ path: path.join(shots, "phase11-01-report.png") });
    await page.getByRole("button", { name: "Check isolation" }).click();
    await expect(page.getByTestId("safety-status")).toContainText("Container isolation");
    await page.screenshot({ path: path.join(shots, "phase12-01-safety.png") });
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
        HARBOR_EMBEDDER: "fake",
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
