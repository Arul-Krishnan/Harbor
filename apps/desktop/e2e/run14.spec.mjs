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

test("shows the model wizard, a typeable prompt, and a terminal", async () => {
  const dataDir = path.join("/tmp", `harbor-run14-${Date.now()}`);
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
        HARBOR_WIZARD: "1",
        HARBOR_DATA_DIR: dataDir,
        HARBOR_BACKEND_URL: `http://127.0.0.1:${port}`,
        HARBOR_E2E_ROOT: projectDir,
      },
    });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.getByTestId("model-wizard")).toBeVisible();
    await expect(page.getByTestId("wizard-machine")).toContainText("GB RAM");
    await expect(page.getByText("deepseek-r1:7b")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "run14-01-wizard.png") });
    await page.getByTestId("cloud-setup").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, "run14-02-cloud.png") });
    await page.getByRole("button", { name: "Not now" }).click();
    await page.getByTestId("open-folder-button").click();
    await page.getByRole("tab", { name: "Chat" }).click();
    const prompt = page.getByTestId("chat-prompt");
    await expect(prompt).toBeVisible();
    const box = await prompt.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThan(40);
    await prompt.fill("What stays on this computer?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("chat-output")).toContainText("read-only");
    await page.screenshot({ path: path.join(shots, "run14-03-prompt.png") });
    await page.getByRole("tab", { name: "Terminal" }).click();
    await expect(page.getByTestId("terminal-shell")).toBeVisible();
    await page.getByTestId("terminal-view").click();
    await page.keyboard.type("echo harbor-terminal-ok\n");
    await expect(page.getByTestId("terminal-view")).toContainText("harbor-terminal-ok", { timeout: 10_000 });
    await page.screenshot({ path: path.join(shots, "run14-04-terminal.png") });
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
