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
const shots = "/opt/cursor/artifacts";
const python = path.join(repoRoot, "apps/backend/.venv/bin/python");

test("opens a file, edits it, zooms, and splits the editor", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-editor-"));
  const projectDir = path.join(dataDir, "sample");
  mkdirSync(path.join(projectDir, "src"), { recursive: true });
  writeFileSync(path.join(projectDir, "src", "main.ts"), "export const ready = true;\n");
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
    await page.getByRole("button", { name: "Expand src" }).click();
    await page.getByText("main.ts").click();
    await expect(page.locator(".view-lines")).toContainText("ready");
    await page.locator(".monaco-editor").click();
    await page.keyboard.type("\nconst edited = 1;");
    await expect(page.locator(".view-lines")).toContainText("edited");
    const box = await page.getByTestId("editor-host").boundingBox();
    expect(box?.height ?? 0).toBeGreaterThan(180);
    await page.keyboard.press("Control+Shift+P");
    await page.getByTestId("command-input").fill("light theme");
    await page.getByTestId("command-input").press("Enter");
    await expect.poll(() => page.evaluate("document.documentElement.dataset.theme")).toBe("light");
    await page.locator(".monaco-editor").click();
    await page.keyboard.press("Control+A");
    await page.screenshot({ path: path.join(shots, "run13-01-editor.png") });
    await page.keyboard.press("Control+Equal");
    await expect(page.getByTestId("status-zoom")).toContainText("110%");
    await page.screenshot({ path: path.join(shots, "run13-02-zoom.png") });
    await page.keyboard.press("Control+\\");
    await expect(page.getByTestId("split-editor")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "run13-03-split.png") });
    await page.keyboard.press("Control+Shift+P");
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.getByTestId("command-input").fill("Zoom");
    await page.screenshot({ path: path.join(shots, "run13-05-commands.png") });
    await page.keyboard.press("Escape");
    await page.getByTestId("activity-settings").click();
    await expect(page.getByTestId("setting-font-size")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "run13-04-settings.png") });
    await page.getByTestId("shortcut-editor").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, "run13-06-shortcuts.png") });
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
