import { createRequire } from "node:module";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import net from "node:net";
import { _electron as electron, expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const sample = path.join(repoRoot, "samples/notes-api");
const shots = "/opt/cursor/artifacts";
const python =
  process.platform === "win32"
    ? path.join(repoRoot, "apps/backend/.venv/Scripts/python.exe")
    : path.join(repoRoot, "apps/backend/.venv/bin/python");

test("dogfoods Phase 1 against the notes sample", async () => {
  const dataDir = path.join("/tmp", `harbor-dogfood-${Date.now()}`);
  mkdirSync(dataDir, { recursive: true });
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
        HARBOR_E2E_ROOT: sample,
      },
    });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId("welcome-screen")).toBeVisible();
    await expect(page.getByTestId("status-connection")).toContainText("Connected", { timeout: 20_000 });
    await page.screenshot({ path: path.join(shots, "phase1-01-welcome.png") });

    await page.getByTestId("open-folder-button").click();
    await expect(page.getByTestId("file-tree")).toBeVisible();
    await expect(page.getByTestId("editor-surface")).toBeVisible();
    await expect(page.getByText("README.md")).toBeVisible();
    await expect(page.getByText("backend")).toBeVisible();
    await page.getByRole("button", { name: "Expand backend" }).click();
    await expect(page.getByText("app.py")).toBeVisible();
    await page.getByRole("button", { name: "Expand frontend" }).click();
    await page.getByRole("button", { name: "Expand src" }).click();
    await expect(page.getByText("App.tsx")).toBeVisible();
    await page.getByText("App.tsx").click();
    await expect(page.locator(".monaco-editor")).toBeVisible();
    await expect(page.locator(".view-lines")).toContainText("export function App");
    await page.screenshot({ path: path.join(shots, "phase1-02-explorer.png") });

    writeFileSync(path.join(sample, "WATCH.txt"), "watcher\n");
    await expect(page.getByText("WATCH.txt")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("activity-search").click();
    await page.getByTestId("search-query").fill("FastAPI");
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.getByText("backend/app.py:3")).toBeVisible();
    await page.getByRole("tab", { name: "Terminal" }).click();
    await expect(page.getByTestId("terminal-view")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "phase2-01-terminal.png") });
    await page.screenshot({ path: path.join(shots, "phase1-03-search.png") });

    await page.getByTestId("activity-settings").click();
    await expect(page.getByRole("heading", { name: "This computer", exact: true })).toBeVisible();
    await page.screenshot({ path: path.join(shots, "phase1-04-settings.png") });

    await page.getByTestId("activity-explorer").click();
    await page.keyboard.press("Control+Shift+P");
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "phase1-05-palette.png") });
    await page.getByTestId("command-input").fill("light theme");
    await page.getByTestId("command-input").press("Enter");
    await expect.poll(() => page.evaluate("document.documentElement.dataset.theme")).toBe("light");
    await page.screenshot({ path: path.join(shots, "phase1-06-light.png") });

    await page.getByTestId("status-theme").click();
    await expect.poll(() => page.evaluate("document.documentElement.dataset.theme")).toBe("dark");

    await page.keyboard.press("Control+Shift+P");
    await page.getByTestId("command-input").fill("close folder");
    await page.getByTestId("command-input").press("Enter");
    await expect(page.getByTestId("welcome-screen")).toBeVisible();
    await expect(page.getByRole("button", { name: /notes-api/ })).toBeVisible();
    await page.screenshot({ path: path.join(shots, "phase1-07-recent.png") });
  } finally {
    rmSync(path.join(sample, "WATCH.txt"), { force: true });
    await app?.close();
    backend.kill();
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
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 20_000;
  let lastError = "no response";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/v1/health`, {
        headers: { Authorization: "Bearer e2e-token" },
      });
      if (response.ok) return;
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "connection failed";
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Harbor backend did not become ready: ${lastError}`);
}
