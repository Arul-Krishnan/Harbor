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

test("opens a local folder and remembers it", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "harbor-e2e-"));
  const projectDir = path.join(dataDir, "harbor-sample");
  mkdirSync(path.join(projectDir, "src"), { recursive: true });
  writeFileSync(path.join(projectDir, "README.md"), "sample\n");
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
    await expect(page.getByTestId("welcome-screen")).toBeVisible();
    await expect(page.getByTestId("status-connection")).toContainText("Connected", { timeout: 20_000 });
    await page.getByTestId("open-folder-button").click();
    await expect(page.getByTestId("editor-surface")).toBeVisible();
    await expect(page.getByText("README.md")).toBeVisible();
    await page.getByRole("button", { name: "Expand src" }).click();
    await expect(page.getByText("main.ts")).toBeVisible();
    await page.keyboard.press("Control+Shift+P");
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.getByTestId("command-input").fill("light theme");
    await page.getByTestId("command-input").press("Enter");
    await expect.poll(() => page.evaluate("document.documentElement.dataset.theme")).toBe("light");
    await page.keyboard.press("Control+Shift+P");
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.getByTestId("command-input").fill("close folder");
    await page.getByTestId("command-input").press("Enter");
    await expect(page.getByTestId("welcome-screen")).toBeVisible();
    await expect(page.getByRole("button", { name: /harbor-sample/ })).toBeVisible();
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
