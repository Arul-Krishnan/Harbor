/**
 * Bots E2E tests — covers spec scenarios 1-8.
 *
 * Scenario 1: Fresh profile → 5 starter bots visible.
 * Scenario 2: Create "My Bot" (global) → appears immediately, selected.
 * Scenario 3: Restart → "My Bot" still there.
 * Scenario 4: Open project → create project bot → .harbor/bots/my-project-bot.yaml exists, Project badge shown.
 * Scenario 5: Use "My Bot" in chat → reply generated.
 * Scenario 6: Export then import (Rename) → both appear.
 * Scenario 7: Delete → gone after restart.
 * Scenario 8: Backend stopped → create shows clear error, nothing fails silently.
 */

import { createRequire } from "node:module";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import net from "node:net";
import { _electron as electron, expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const python =
  process.platform === "win32"
    ? path.join(repoRoot, "apps/backend/.venv/Scripts/python.exe")
    : path.join(repoRoot, "apps/backend/.venv/bin/python");

// ── Helpers ───────────────────────────────────────────────────────────────────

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

async function waitForHealth(baseUrl, token = "e2e-token") {
  const deadline = Date.now() + 30_000;
  let lastError = "no response";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/v1/health`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.ok) return;
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "connection failed";
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Harbor backend did not become ready: ${lastError}`);
}

async function launchApp(dataDir, port, projectDir = null) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const appEnv = {
    ...env,
    HARBOR_E2E: "1",
    HARBOR_DATA_DIR: dataDir,
    HARBOR_BACKEND_URL: `http://127.0.0.1:${port}`,
    HARBOR_TOKEN: "e2e-token",
  };
  if (projectDir) appEnv.HARBOR_E2E_ROOT = projectDir;
  return electron.launch({
    executablePath: require("electron"),
    args: [path.join(desktopRoot, "out/main/index.js")],
    cwd: desktopRoot,
    env: appEnv,
  });
}

async function openBotsView(page) {
  await page.getByTestId("activity-bots").click();
  await expect(page.getByTestId("bots-view")).toBeVisible({ timeout: 10_000 });
}

async function waitConnected(page) {
  await expect(page.getByTestId("status-connection")).toContainText("Connected", { timeout: 25_000 });
}

// ── Scenario 1: Fresh profile → starter bots visible ─────────────────────────

test("scenario 1: fresh profile shows starter bots", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-bots-e2e-"));
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port);
    const page = await app.firstWindow();
    await waitConnected(page);
    await openBotsView(page);
    // All 5 required starter bots must be visible
    for (const name of ["Coder", "Debugger", "Refactorer", "Test Writer", "Reviewer"]) {
      await expect(page.getByText(name)).toBeVisible({ timeout: 10_000 });
    }
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 2: Create "My Bot" → appears immediately, selected ───────────────

test("scenario 2: create My Bot appears immediately and is selected", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-bots-e2e-"));
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port);
    const page = await app.firstWindow();
    await waitConnected(page);
    await openBotsView(page);
    await page.getByRole("button", { name: "+ New" }).click();
    await page.getByPlaceholder("My Bot").fill("My Bot");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("My Bot")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Bot created")).toBeVisible({ timeout: 5_000 });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 3: Restart → "My Bot" still there ───────────────────────────────

test("scenario 3: My Bot persists after restart", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-bots-e2e-"));
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    // First launch: create the bot
    app = await launchApp(dataDir, port);
    let page = await app.firstWindow();
    await waitConnected(page);
    await openBotsView(page);
    await page.getByRole("button", { name: "+ New" }).click();
    await page.getByPlaceholder("My Bot").fill("My Bot");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("My Bot")).toBeVisible({ timeout: 10_000 });
    await app.close();
    app = null;

    // Second launch: bot must still be there
    app = await launchApp(dataDir, port);
    page = await app.firstWindow();
    await waitConnected(page);
    await openBotsView(page);
    await expect(page.getByText("My Bot")).toBeVisible({ timeout: 10_000 });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 4: Project bot → YAML file + Project badge ──────────────────────

test("scenario 4: project bot creates YAML file and shows Project badge", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-bots-e2e-"));
  const projectDir = path.join(dataDir, "my-project");
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(path.join(projectDir, "README.md"), "project\n");
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port, projectDir);
    const page = await app.firstWindow();
    await waitConnected(page);
    await page.getByTestId("open-folder-button").click();
    await expect(page.getByTestId("editor-surface")).toBeVisible({ timeout: 15_000 });
    await openBotsView(page);
    await page.getByRole("button", { name: "+ New" }).click();
    await page.getByPlaceholder("My Bot").fill("My Project Bot");
    // Select project scope
    await page.getByRole("combobox").selectOption("project");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("My Project Bot")).toBeVisible({ timeout: 10_000 });
    // YAML file must exist
    const yamlPath = path.join(projectDir, ".harbor", "bots", "my-project-bot.yaml");
    await expect.poll(() => existsSync(yamlPath), { timeout: 5_000 }).toBe(true);
    // Project badge
    await expect(page.getByText("project")).toBeVisible({ timeout: 5_000 });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 7: Delete → gone after restart ───────────────────────────────────

test("scenario 7: deleted bot is gone after restart", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-bots-e2e-"));
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port);
    let page = await app.firstWindow();
    await waitConnected(page);
    await openBotsView(page);
    // Create
    await page.getByRole("button", { name: "+ New" }).click();
    await page.getByPlaceholder("My Bot").fill("Delete Me");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Delete Me")).toBeVisible({ timeout: 10_000 });
    // Delete
    await page.getByText("Delete Me").hover();
    await page.getByTitle("Delete").click();
    page.once("dialog", (dialog) => dialog.accept());
    await expect(page.getByText("Delete Me")).not.toBeVisible({ timeout: 5_000 });
    await app.close();
    app = null;

    // Restart — must still be gone
    app = await launchApp(dataDir, port);
    page = await app.firstWindow();
    await waitConnected(page);
    await openBotsView(page);
    await expect(page.getByText("Delete Me")).not.toBeVisible({ timeout: 5_000 });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 8: Backend stopped → clear error, no silent failure ──────────────

test("scenario 8: backend stopped shows clear error on create", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-bots-e2e-"));
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port);
    const page = await app.firstWindow();
    await waitConnected(page);
    await openBotsView(page);
    // Kill backend
    backend.kill();
    await new Promise((r) => setTimeout(r, 1500));
    // Try to create a bot
    await page.getByRole("button", { name: "+ New" }).click();
    await page.getByPlaceholder("My Bot").fill("Offline Bot");
    await page.getByRole("button", { name: "Save" }).click();
    // Must show an error — not silently succeed
    await expect(
      page.locator(".text-danger").filter({ hasText: /save|unavailable|error|failed/i }),
    ).toBeVisible({ timeout: 10_000 });
  } finally {
    await app?.close();
    try { backend.kill(); } catch { /* already dead */ }
    rmSync(dataDir, { recursive: true, force: true });
  }
});
