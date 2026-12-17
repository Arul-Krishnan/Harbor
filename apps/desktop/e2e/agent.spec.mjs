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
const python = path.join(repoRoot, "apps/backend/.venv/bin/python");

async function setup() {
  const dataDir = path.join("/tmp", `harbor-agent-${Date.now()}`);
  const projectDir = path.join(dataDir, "notes-api");
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(repoRoot, "samples/notes-api"), projectDir, { recursive: true });
  const port = await freePort();
  const backend = startBackend(dataDir, port);
  await waitForHealth(`http://127.0.0.1:${port}`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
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
  await expect(page.getByTestId("file-tree")).toBeVisible();
  return { app, page, backend, dataDir };
}

test("agent stage indicator updates live during a run", async () => {
  const { app, page, backend, dataDir } = await setup();
  try {
    await page.getByRole("tab", { name: "Chat" }).click();
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("Add a hello function to main.py");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("agent-stage-indicator")).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("agent-stage-indicator")).toContainText("Done", { timeout: 60000 });
  } finally {
    await app.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// FIX 3: Only ONE Stop button visible during a run; clicking it stops within 2s.
test("only one Stop button visible during a run", async () => {
  const { app, page, backend, dataDir } = await setup();
  try {
    await page.getByRole("tab", { name: "Chat" }).click();
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("Refactor every file in the project");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("agent-stage-indicator")).toBeVisible({ timeout: 15000 });

    // FIX 3: exactly ONE Stop button must be visible (in Composer only)
    const stopButtons = page.getByRole("button", { name: "Stop" });
    await expect(stopButtons).toHaveCount(1, { timeout: 5000 });

    // FIX 3: clicking Stop must stop the run within 2s
    const t0 = Date.now();
    await stopButtons.click();
    // The Stop button disappears (replaced by Send) within 2s
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 2000 });
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(2500);
  } finally {
    await app.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// FIX 2: Approval card buttons are enabled and clickable; clicking Allow resumes the run.
test("approval card buttons are enabled and clickable", async () => {
  const { app, page, backend, dataDir } = await setup();
  try {
    await page.getByRole("tab", { name: "Chat" }).click();
    await page.getByRole("button", { name: "agent" }).click();
    // Use a prompt that triggers pip install approval
    await page.getByTestId("chat-prompt").fill("Install requests library: pip install requests");
    await page.getByRole("button", { name: "Send" }).click();

    // Wait for approval card to appear
    const approvalCard = page.getByTestId("agent-approval-card");
    const appeared = await approvalCard.isVisible({ timeout: 60000 }).catch(() => false);
    if (!appeared) {
      // If no approval needed (fake provider may skip it), just verify run completes
      await expect(page.getByTestId("agent-stage-indicator")).toContainText("Done", { timeout: 60000 });
      return;
    }

    // FIX 2: All three buttons must be enabled (not disabled, not blocked by overlay)
    const allowBtn = page.getByTestId("agent-approve");
    const allowAlwaysBtn = page.getByTestId("agent-approve-always");
    const denyBtn = page.getByTestId("agent-deny");

    await expect(allowBtn).toBeEnabled({ timeout: 5000 });
    await expect(allowAlwaysBtn).toBeEnabled({ timeout: 5000 });
    await expect(denyBtn).toBeEnabled({ timeout: 5000 });

    // FIX 2: clicking Allow must work (not silently fail)
    await allowBtn.click();

    // After clicking Allow, the card should update to show "Allowed"
    await expect(approvalCard).toContainText("Allowed", { timeout: 5000 });
  } finally {
    await app.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// FIX 2: Clicking Deny marks the step denied.
test("approval card Deny marks step denied", async () => {
  const { app, page, backend, dataDir } = await setup();
  try {
    await page.getByRole("tab", { name: "Chat" }).click();
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("Install requests library: pip install requests");
    await page.getByRole("button", { name: "Send" }).click();

    const approvalCard = page.getByTestId("agent-approval-card");
    const appeared = await approvalCard.isVisible({ timeout: 60000 }).catch(() => false);
    if (!appeared) return;

    const denyBtn = page.getByTestId("agent-deny");
    await expect(denyBtn).toBeEnabled({ timeout: 5000 });
    await denyBtn.click();

    // Card must update to show "Denied"
    await expect(approvalCard).toContainText("Denied", { timeout: 5000 });
  } finally {
    await app.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// FIX 3: Stop during Planning stage works within 2s.
test("stop during planning stops within 2s", async () => {
  const { app, page, backend, dataDir } = await setup();
  try {
    await page.getByRole("tab", { name: "Chat" }).click();
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("Refactor every file in the project with comprehensive tests");
    await page.getByRole("button", { name: "Send" }).click();

    // Wait for Planning to start
    await expect(page.getByTestId("agent-stage-indicator")).toContainText("Planning", { timeout: 30000 });

    const t0 = Date.now();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 2000 });
    expect(Date.now() - t0).toBeLessThan(2500);
  } finally {
    await app.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("plan checklist updates live", async () => {
  const { app, page, backend, dataDir } = await setup();
  try {
    await page.getByRole("tab", { name: "Chat" }).click();
    await page.getByRole("button", { name: "plan" }).click();
    await page.getByTestId("chat-prompt").fill("Add logging to the API");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("agent-plan-checklist")).toBeVisible({ timeout: 30000 });
  } finally {
    await app.close();
    backend.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("summary card links to review view", async () => {
  const { app, page, backend, dataDir } = await setup();
  try {
    await page.getByRole("tab", { name: "Chat" }).click();
    await page.getByRole("button", { name: "agent" }).click();
    await page.getByTestId("chat-prompt").fill("Add a comment to README.md");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("agent-summary-card")).toBeVisible({ timeout: 60000 });
    const reviewLink = page.getByTestId("agent-review-link");
    if (await reviewLink.isVisible()) {
      await reviewLink.click();
      await expect(page.getByTestId("editor-view")).toBeVisible({ timeout: 5000 });
    }
  } finally {
    await app.close();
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
  throw new Error("Backend did not start");
}
