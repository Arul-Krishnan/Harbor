import { createRequire } from "node:module";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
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

test("reviews Phase 2, Git, and model status on a sample project", async () => {
  const dataDir = path.join("/tmp", `harbor-review-${Date.now()}`);
  const projectDir = path.join(dataDir, "notes-api");
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(repoRoot, "samples/notes-api"), projectDir, { recursive: true });
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Harbor",
    GIT_AUTHOR_EMAIL: "harbor@localhost",
    GIT_COMMITTER_NAME: "Harbor",
    GIT_COMMITTER_EMAIL: "harbor@localhost",
  };
  execFileSync("git", ["init", "-b", "main"], { cwd: projectDir, env: gitEnv });
  execFileSync("git", ["add", "."], { cwd: projectDir, env: gitEnv });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: projectDir, env: gitEnv });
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
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId("open-folder-button").click();
    await page.getByRole("button", { name: "Expand frontend" }).click();
    await page.getByRole("button", { name: "Expand src" }).click();
    await page.getByText("App.tsx").click();
    await expect(page.locator(".monaco-editor")).toBeVisible();
    await expect(page.locator(".minimap")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "phase2-02-editor.png") });

    await page.locator(".monaco-editor").click();
    await page.keyboard.type("\nconst reviewed = true;\n");
    await expect(page.getByLabel("Unsaved changes")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "phase2-03-dirty.png") });
    await page.getByRole("button", { name: "Close frontend/src/App.tsx" }).click();
    await expect(page.getByText("Save changes to frontend/src/App.tsx?")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.keyboard.press("Control+s");
    await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);

    await page.getByTestId("activity-search").click();
    await page.getByTestId("search-query").fill("FastAPI");
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.getByText("backend/app.py:3")).toBeVisible();

    await page.getByRole("tab", { name: "Terminal" }).click();
    await expect(page.getByTestId("terminal-note")).toContainText("model-written");
    await page.screenshot({ path: path.join(shots, "phase2-04-terminal.png") });

    await page.getByTestId("activity-source").click();
    await expect(page.getByTestId("source-control")).toBeVisible();
    await expect(page.getByTestId("source-control").getByRole("button", { name: "frontend/src/App.tsx" })).toBeVisible();
    await page.screenshot({ path: path.join(shots, "git-01-source.png") });
    await page.getByRole("button", { name: "Stage" }).click();
    await page.getByTestId("commit-message").fill("Review the sample");
    await page.getByRole("button", { name: "Commit" }).click();
    await expect(page.getByText("Review the sample")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("activity-settings").click();
    await page.getByPlaceholder("Filter models").fill("coder");
    await expect(page.getByText("Qwen2.5-Coder 7B Instruct")).toBeVisible();
    await expect(page.getByTestId("model-runtime")).toContainText("No engine has reported live RAM or VRAM");
    await expect(page.getByText("No download is in progress")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "phase3-01-models.png") });
    await page.screenshot({ path: path.join(shots, "phase4-01-runtime.png") });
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
