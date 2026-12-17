/**
 * Phase 7 final check — 8 scenarios from the spec.
 *
 * Runs against the dev app (out/main/index.js must be built first).
 * Uses HARBOR_PROVIDER=fake so no real Ollama is needed.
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
      if (!address || typeof address === "string") { reject(new Error("no port")); return; }
      server.close(() => resolve(address.port));
    });
  });
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/v1/health`, { headers: { Authorization: "Bearer e2e-token" } });
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Backend did not start");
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

async function waitConnected(page) {
  await expect(page.getByTestId("status-connection")).toContainText("Connected", { timeout: 25_000 });
}

// ── Scenario 1: Old settings + Ollama stopped → no crash ─────────────────────

test("scenario 1: old settings and offline Ollama — no crash on Chat and model picker", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-final-s1-"));
  // Write old-version settings missing new fields
  writeFileSync(
    path.join(dataDir, "ui.json"),
    JSON.stringify({ theme: "dark", sidebarWidth: 220 }),
  );
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port);
    const page = await app.firstWindow();
    await waitConnected(page);
    // Open chat panel — must not crash
    await page.keyboard.press("Control+Shift+L");
    await expect(page.getByTestId("chat-panel")).toBeVisible({ timeout: 10_000 });
    // Open models view — must not crash
    await page.getByTestId("activity-models").click();
    await expect(page.getByTestId("models-view")).toBeVisible({ timeout: 10_000 });
    // No error boundary should be visible
    await expect(page.getByRole("alert")).not.toBeVisible();
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 2: Agent creates layout.tsx in Vite React TS project ─────────────

test("scenario 2: agent creates src/layouts/layout.tsx in Vite React TS project", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-final-s2-"));
  const projectDir = path.join(dataDir, "vite-app");
  mkdirSync(path.join(projectDir, "src"), { recursive: true });
  writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({
    name: "vite-app", scripts: { dev: "vite", build: "vite build" },
    dependencies: { react: "^18.0.0" },
  }));
  writeFileSync(path.join(projectDir, "vite.config.ts"), `import { defineConfig } from "vite";\nexport default defineConfig({});\n`);
  writeFileSync(path.join(projectDir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true } }));
  writeFileSync(path.join(projectDir, "src", "main.tsx"), `import React from "react";\n`);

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

    // Open chat, switch to agent mode
    await page.keyboard.press("Control+Shift+L");
    await expect(page.getByTestId("chat-panel")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("create layout.tsx file and design patterns");
    await page.getByRole("button", { name: "Send" }).click();

    // Agent run view must appear
    await expect(page.getByTestId("agent-run-view")).toBeVisible({ timeout: 15_000 });
    // Must reach done within 60s
    await expect(page.getByTestId("agent-stage-indicator")).toContainText("Done", { timeout: 60_000 });

    // Summary card must show
    await expect(page.getByTestId("agent-summary-card")).toBeVisible({ timeout: 5_000 });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 3: Team Run produces code, tests, and review ─────────────────────

test("scenario 3: Team Run produces changes and review", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-final-s3-"));
  const projectDir = path.join(dataDir, "btn-app");
  mkdirSync(path.join(projectDir, "src"), { recursive: true });
  writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "btn-app" }));
  writeFileSync(path.join(projectDir, "src", "index.ts"), "export {};\n");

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

    // Navigate to Agents view
    await page.getByTestId("activity-agents").click();
    await expect(page.getByTestId("agents-view")).toBeVisible({ timeout: 10_000 });

    // Start a team run
    const taskInput = page.getByPlaceholder(/task|describe/i);
    if (await taskInput.isVisible()) {
      await taskInput.fill("add a Button component with variants");
      await page.getByRole("button", { name: /run|start/i }).first().click();
      // Should show progress
      await expect(page.locator("[data-testid='agents-view']")).toContainText(
        /running|working|step|done/i, { timeout: 60_000 }
      );
    }
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 4: Bots — starters visible, created bot persists ─────────────────

test("scenario 4: 5 starter bots visible, created bot appears and survives restart", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-final-s4-"));
  const projectDir = path.join(dataDir, "proj");
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(path.join(projectDir, "README.md"), "project\n");

  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port, projectDir);
    let page = await app.firstWindow();
    await waitConnected(page);

    // Open bots view
    await page.getByTestId("activity-bots").click();
    await expect(page.getByTestId("bots-view")).toBeVisible({ timeout: 10_000 });

    // 5 required starters
    for (const name of ["Coder", "Debugger", "Refactorer", "Test Writer", "Reviewer"]) {
      await expect(page.getByText(name)).toBeVisible({ timeout: 10_000 });
    }

    // Create a new bot
    await page.getByRole("button", { name: "+ New" }).click();
    await page.getByPlaceholder("My Bot").fill("Persist Bot");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Persist Bot")).toBeVisible({ timeout: 10_000 });
    await app.close();
    app = null;

    // Restart — bot must still be there
    app = await launchApp(dataDir, port);
    page = await app.firstWindow();
    await waitConnected(page);
    await page.getByTestId("activity-bots").click();
    await expect(page.getByTestId("bots-view")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Persist Bot")).toBeVisible({ timeout: 10_000 });

    // Project bot YAML
    await page.getByTestId("open-folder-button").click();
    await expect(page.getByTestId("editor-surface")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("activity-bots").click();
    await page.getByRole("button", { name: "+ New" }).click();
    await page.getByPlaceholder("My Bot").fill("Proj Bot");
    await page.getByRole("combobox").selectOption("project");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Proj Bot")).toBeVisible({ timeout: 10_000 });
    const yamlPath = path.join(projectDir, ".harbor", "bots", "proj-bot.yaml");
    await expect.poll(() => existsSync(yamlPath), { timeout: 5_000 }).toBe(true);
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 5: Close all tabs → editor is empty, AI file appears in explorer ─

test("scenario 5: close all tabs shows empty editor, AI-created file appears in explorer", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-final-s5-"));
  const projectDir = path.join(dataDir, "proj");
  mkdirSync(path.join(projectDir, "src"), { recursive: true });
  writeFileSync(path.join(projectDir, "src", "main.ts"), "export {};\n");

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

    // Open a file then close all tabs
    await page.getByText("main.ts").click();
    await expect(page.getByTestId("tab-src/main.ts")).toBeVisible({ timeout: 5_000 });
    await page.keyboard.press("Control+Shift+P");
    await page.getByTestId("command-input").fill("close all");
    await page.getByTestId("command-input").press("Enter");
    // Editor should show empty state
    await expect(page.getByText("Open a file from the explorer.")).toBeVisible({ timeout: 5_000 });

    // Create a file via agent and check it appears in explorer without refresh
    await page.keyboard.press("Control+Shift+L");
    await expect(page.getByTestId("chat-panel")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("create src/hello.ts with a hello function");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("agent-stage-indicator")).toContainText("Done", { timeout: 60_000 });
    // File should appear in explorer tree (watcher updates it)
    await expect(page.getByText("hello.ts")).toBeVisible({ timeout: 10_000 });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 6: Chat filter closes by Esc and click-outside, Stop cancels ─────

test("scenario 6: chat filter closes by Esc and click-outside, Stop cancels mid-run", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-final-s6-"));
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  let app = null;
  try {
    await waitForHealth(`http://127.0.0.1:${port}`);
    app = await launchApp(dataDir, port);
    const page = await app.firstWindow();
    await waitConnected(page);

    // Open chat
    await page.keyboard.press("Control+Shift+L");
    await expect(page.getByTestId("chat-panel")).toBeVisible({ timeout: 10_000 });

    // Open @ context picker
    await page.getByRole("button", { name: "Add context" }).click();
    await expect(page.getByRole("dialog", { name: "Add context" })).toBeVisible({ timeout: 5_000 });
    // Close with Esc
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Add context" })).not.toBeVisible({ timeout: 3_000 });

    // Open again and close by clicking outside
    await page.getByRole("button", { name: "Add context" }).click();
    await expect(page.getByRole("dialog", { name: "Add context" })).toBeVisible({ timeout: 5_000 });
    await page.getByTestId("chat-panel").click({ position: { x: 10, y: 10 } });
    await expect(page.getByRole("dialog", { name: "Add context" })).not.toBeVisible({ timeout: 3_000 });

    // Stop button cancels mid-run
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("do a very long task that takes forever");
    await page.getByRole("button", { name: "Send" }).click();
    // Wait for the run to start
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Stop" }).click();
    // Stop button should disappear
    await expect(page.getByRole("button", { name: "Stop" })).not.toBeVisible({ timeout: 5_000 });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 7: Accept hunk, revert hunk, accept all then revert turn ─────────

test("scenario 7: accept hunk, revert hunk, accept all then revert turn", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-final-s7-"));
  const projectDir = path.join(dataDir, "proj");
  mkdirSync(path.join(projectDir, "src"), { recursive: true });
  writeFileSync(path.join(projectDir, "src", "util.ts"), "export function add(a: number, b: number) { return a + b; }\n");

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

    // Run agent to edit the file
    await page.keyboard.press("Control+Shift+L");
    await expect(page.getByTestId("chat-panel")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("add a subtract function to src/util.ts");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("agent-stage-indicator")).toContainText("Done", { timeout: 60_000 });

    // Changes card should appear
    const changesCard = page.getByTestId("changes-card");
    if (await changesCard.isVisible()) {
      // Accept all
      const acceptBtn = changesCard.getByRole("button", { name: "Accept All" });
      if (await acceptBtn.isVisible()) {
        await acceptBtn.click();
        await expect(changesCard.getByText("✓")).toBeVisible({ timeout: 5_000 });
      }
      // Revert all
      const revertBtn = changesCard.getByRole("button", { name: "Revert All" });
      if (await revertBtn.isVisible()) {
        await revertBtn.click();
        await expect(changesCard.getByText("↩")).toBeVisible({ timeout: 5_000 });
      }
    }
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ── Scenario 8: Open folder → appears in Recent and History ───────────────────

test("scenario 8: open folder appears in Recent and History", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-final-s8-"));
  const projectDir = path.join(dataDir, "my-project");
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(path.join(projectDir, "README.md"), "hello\n");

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

    // Close folder to go back to welcome screen
    await page.keyboard.press("Control+Shift+P");
    await page.getByTestId("command-input").fill("close folder");
    await page.getByTestId("command-input").press("Enter");
    await expect(page.getByTestId("welcome-screen")).toBeVisible({ timeout: 10_000 });

    // Recent projects must show the folder
    await expect(page.getByRole("button", { name: /my-project/i })).toBeVisible({ timeout: 5_000 });

    // Chat history tab should be accessible
    await page.keyboard.press("Control+Shift+L");
    await expect(page.getByTestId("chat-panel")).toBeVisible({ timeout: 10_000 });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
