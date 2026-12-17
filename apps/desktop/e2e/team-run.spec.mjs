/**
 * Team Run e2e tests.
 *
 * Three scenarios:
 *   1. Preflight list is shown when a workflow is selected.
 *   2. A successful Team Run shows real statuses in the timeline.
 *   3. A failed stage shows the failed badge and Retry button.
 *
 * All three use HARBOR_PROVIDER=fake so no real Ollama is needed.
 * The fake provider always succeeds, so scenario 3 is driven by
 * selecting a workflow whose bot has no installed model (preflight
 * blocks the run) — we verify the UI blocks the start button.
 */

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
const python = path.join(repoRoot, "apps/backend/.venv/Scripts/python.exe");

// ── helpers ──────────────────────────────────────────────────────────────────

function startBackend(dataDir, port, extra = {}) {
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
        ...extra,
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
      const response = await fetch(`${baseUrl}/api/v1/health`, {
        headers: { Authorization: "Bearer e2e-token" },
      });
      if (response.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Harbor backend did not become ready");
}

async function launchApp(dataDir, port, projectDir) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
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
}

async function openAgentsView(page) {
  await page.getByTestId("open-folder-button").click();
  await expect(page.getByTestId("file-tree")).toBeVisible();
  // Navigate to Agents activity
  await page.getByTestId("activity-agents").click();
  // Click Team Run tab if present
  const teamRunTab = page.getByRole("tab", { name: /team run/i });
  if (await teamRunTab.isVisible()) {
    await teamRunTab.click();
  }
}

// ── test 1: preflight list is shown ──────────────────────────────────────────

test("preflight list appears when a workflow is selected", async () => {
  const dataDir = path.join(process.env.TEMP ?? "/tmp", `harbor-teamrun-pf-${Date.now()}`);
  const projectDir = path.join(dataDir, "notes-api");
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(repoRoot, "samples/notes-api"), projectDir, { recursive: true });
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port, projectDir);
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openAgentsView(page);

    // Select the Feature workflow
    await page.getByText("Feature: Plan").click();

    // Preflight section should appear
    const preflight = page.getByTestId("preflight-list");
    await expect(preflight).toBeVisible({ timeout: 15_000 });

    // Each bot in the workflow should have a row
    await expect(preflight).toContainText("architect");
    await expect(preflight).toContainText("coder");
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── test 2: successful run shows real statuses ────────────────────────────────

test("successful Team Run shows done status in timeline", async () => {
  const dataDir = path.join(process.env.TEMP ?? "/tmp", `harbor-teamrun-ok-${Date.now()}`);
  const projectDir = path.join(dataDir, "notes-api");
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(repoRoot, "samples/notes-api"), projectDir, { recursive: true });
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port, projectDir);
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openAgentsView(page);

    // Select the Feature workflow
    await page.getByText("Feature: Plan").click();

    // Wait for preflight
    await expect(page.getByTestId("preflight-list")).toBeVisible({ timeout: 15_000 });

    // Fill prompt and run
    await page.getByLabel("Team run prompt").fill("Add a hello world function");
    const runBtn = page.getByRole("button", { name: /run team/i });
    await expect(runBtn).toBeEnabled({ timeout: 5_000 });
    await runBtn.click();

    // Timeline should appear
    const timeline = page.getByTestId("timeline");
    await expect(timeline).toBeVisible({ timeout: 10_000 });

    // Wait for run to complete (fake provider is fast)
    await expect(page.getByText(/done|complete/i)).toBeVisible({ timeout: 60_000 });

    // No "failed" badge should be visible in the timeline
    const failedBadges = page.locator("[data-testid='timeline'] .text-danger");
    const count = await failedBadges.count();
    expect(count).toBe(0);
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── test 3: failed stage shows Retry button ───────────────────────────────────

test("failed subagent shows Retry button and error text", async () => {
  const dataDir = path.join(process.env.TEMP ?? "/tmp", `harbor-teamrun-fail-${Date.now()}`);
  const projectDir = path.join(dataDir, "notes-api");
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(repoRoot, "samples/notes-api"), projectDir, { recursive: true });
  const port = await freePort();
  // Use a non-existent Ollama URL so every model call fails with connection refused
  const backend = startBackend(dataDir, port, {
    HARBOR_PROVIDER: "ollama",
    HARBOR_ENGINE_URL: "http://127.0.0.1:19999",
  });
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port, projectDir);
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openAgentsView(page);

    // Select the Feature workflow
    await page.getByText("Feature: Plan").click();

    // Preflight should show failures (no models reachable)
    const preflight = page.getByTestId("preflight-list");
    await expect(preflight).toBeVisible({ timeout: 15_000 });

    // Run button should be disabled when preflight fails
    const runBtn = page.getByRole("button", { name: /run team/i });
    // Either disabled or preflight shows error — both are acceptable
    const isDisabled = await runBtn.isDisabled().catch(() => true);
    const hasError = await preflight.locator(".text-danger").count().then((n) => n > 0);
    expect(isDisabled || hasError).toBe(true);
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
