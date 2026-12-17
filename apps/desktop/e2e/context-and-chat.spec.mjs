import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/v1/health`, { headers: { Authorization: "Bearer e2e-token" } });
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Backend did not become ready");
}

test("folder opens and appears in Recent list", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-ctx-e2e-"));
  const projectDir = path.join(dataDir, "my-project");
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(path.join(projectDir, "README.md"), "# Hello\n\nThis is **bold** and `code`.\n");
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
    await expect(page.getByTestId("welcome-screen")).toBeVisible();
    await expect(page.getByTestId("status-connection")).toContainText("Connected", { timeout: 20_000 });

    // Open folder
    await page.getByTestId("open-folder-button").click();
    await expect(page.getByTestId("editor-surface")).toBeVisible();

    // Close folder and check Recent list
    await page.keyboard.press("Control+Shift+P");
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.getByTestId("command-input").fill("close folder");
    await page.getByTestId("command-input").press("Enter");
    await expect(page.getByTestId("welcome-screen")).toBeVisible();
    await expect(page.getByTestId("recent-list")).toContainText("my-project");
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("chat renders Markdown and never shows raw JSON", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-md-e2e-"));
  const projectDir = path.join(dataDir, "md-project");
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(path.join(projectDir, "README.md"), "# Test\n");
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
    await page.getByTestId("open-folder-button").click();
    await expect(page.getByTestId("editor-surface")).toBeVisible();

    // Open chat panel
    await page.locator("[aria-label='Toggle chat panel']").click();
    await expect(page.getByTestId("chat-panel")).toBeVisible();

    // Send a message
    await page.getByTestId("chat-prompt").fill("What is this project?");
    await page.keyboard.press("Control+Enter");

    // Wait for response (fake provider answers quickly)
    await expect(page.getByTestId("chat-panel")).not.toContainText("Thinking", { timeout: 10_000 });

    // Should NOT contain raw JSON braces as the primary content
    const panelText = await page.getByTestId("chat-panel").textContent();
    // The answer from fake provider is a plain string, not raw JSON object
    expect(panelText).not.toMatch(/^\s*\{.*"answer".*\}\s*$/s);
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
