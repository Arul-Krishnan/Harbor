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

test.skip(process.env.HARBOR_REAL_MODELS !== "1", "Set HARBOR_REAL_MODELS=1 to call Ollama.");
test.setTimeout(1_500_000);

test("indexes with nomic embeddings and runs the local dev team", async () => {
  const dataDir = path.join("/tmp", `harbor-real-${Date.now()}`);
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
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByTestId("open-folder-button").click();
    await page.getByTestId("activity-index").click();
    await page.getByRole("button", { name: "Index this folder" }).click();
    await expect(page.getByTestId("index-summary")).toContainText("nomic-embed-text", { timeout: 180_000 });
    await expect(page.getByTestId("index-summary")).toContainText("ollama");
    await page.getByLabel("Search the index").fill("persistence across restarts");
    await page.getByRole("button", { name: "Search index" }).click();
    await expect(page.getByTestId("index-context")).toContainText("NOTES", { timeout: 60_000 });
    await page.screenshot({ path: path.join(shots, "real-01-embeddings.png") });
    await page.getByTestId("activity-agents").click();
    await page.getByRole("button", { name: "Plan the open folder" }).click();
    await expect(page.getByTestId("workflow-status")).toContainText("waiting-approval", { timeout: 1_200_000 });
    await expect(page.getByTestId("workflow-plan")).not.toBeEmpty();
    await page.screenshot({ path: path.join(shots, "real-02-dev-team.png") });
    await page.getByTestId("activity-index").click();
    await page.getByRole("button", { name: "Review this folder" }).click();
    await expect(page.getByTestId("review-findings")).toContainText(/code-review|security|business-logic|performance/, { timeout: 900_000 });
    await page.screenshot({ path: path.join(shots, "real-03-review.png") });
  } finally {
    await app?.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("reviews the notes sample with the local review models", async () => {
  const dataDir = path.join("/tmp", `harbor-review-${Date.now()}`);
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
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByTestId("open-folder-button").click();
    await page.getByTestId("activity-index").click();
    await page.getByRole("button", { name: "Review this folder" }).click();
    await expect(page.getByTestId("review-findings")).toContainText(/code-review|security|business-logic|performance/, { timeout: 900_000 });
    await page.screenshot({ path: path.join(shots, "real-03-review.png") });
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
        HARBOR_PROVIDER: "ollama",
        HARBOR_EMBEDDER: "ollama",
        HARBOR_ENGINE_URL: "http://127.0.0.1:11434",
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
