import { createRequire } from "node:module";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { _electron as electron, expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const shots = "/opt/cursor/artifacts";
const python = path.join(repoRoot, "apps/backend/.venv/bin/python");

test("shows a real SpotBugs finding on the Spring sample", async () => {
  const dataDir = path.join("/tmp", `harbor-java-${Date.now()}`);
  const projectDir = path.join(dataDir, "spring-notes");
  mkdirSync(dataDir, { recursive: true });
  cpSync(path.join(repoRoot, "samples/spring-notes"), projectDir, { recursive: true });
  const classes = path.join(projectDir, "target", "classes");
  mkdirSync(classes, { recursive: true });
  const sources = [
    path.join(projectDir, "src/main/java/harbor/notes/UnsafeNote.java"),
    path.join(projectDir, "src/main/java/harbor/notes/NoteController.java"),
  ];
  const compiled = spawnSync("javac", ["-d", classes, ...sources], { encoding: "utf8" });
  if (compiled.status !== 0) {
    throw new Error(compiled.stderr || "javac failed");
  }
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
        HARBOR_SCANNER_DIR: "/tmp/scanners",
      },
    });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByTestId("open-folder-button").click();
    await page.getByTestId("activity-index").click();
    await page.getByRole("button", { name: "Run scanners" }).click();
    await expect(page.getByTestId("scanner-results")).toContainText("NP_ALWAYS_NULL", { timeout: 60_000 });
    await page.screenshot({ path: path.join(shots, "scanners-01-spotbugs.png") });
    await page.getByRole("button", { name: "Run dependency check" }).click();
    await expect(page.getByTestId("scanner-results")).toContainText("CVE-2022-22965", { timeout: 120_000 });
    await page.screenshot({ path: path.join(shots, "scanners-02-dependency-check.png") });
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
        HARBOR_SCANNER_DIR: "/tmp/scanners",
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
