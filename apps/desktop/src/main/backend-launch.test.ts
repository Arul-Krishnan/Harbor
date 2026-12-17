import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { bundledBackendCommand, venvBackendCommand, windowsPythonCommand } from "./backend-launch";

test("finds a bundled linux backend executable", () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-backend-"));
  const resources = path.join(root, "resources");
  mkdirSync(path.join(resources, "backend"), { recursive: true });
  writeFileSync(path.join(resources, "backend", "harbor-backend"), "");
  const found = bundledBackendCommand(resources, "linux");
  expect(found?.command.endsWith(`${path.sep}backend${path.sep}harbor-backend`)).toBe(true);
  expect(bundledBackendCommand(resources, "win32")).toBeNull();
});

test("uses the bundled Windows Python when it is present", () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-winpy-"));
  const resources = path.join(root, "resources");
  mkdirSync(path.join(resources, "windows-python"), { recursive: true });
  mkdirSync(path.join(resources, "backend-src", "src"), { recursive: true });
  writeFileSync(path.join(resources, "windows-python", "python.exe"), "");
  const found = windowsPythonCommand(resources);
  expect(found?.command.endsWith(`${path.sep}windows-python${path.sep}python.exe`)).toBe(true);
  expect(found?.args).toEqual(["-m", "harbor_backend"]);
});

test("finds a prepared virtualenv when the freeze is absent", () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-venv-"));
  const resources = path.join(root, "resources");
  const dataDir = path.join(root, "data");
  mkdirSync(path.join(resources, "backend-src", "src"), { recursive: true });
  mkdirSync(path.join(dataDir, "venv", "bin"), { recursive: true });
  writeFileSync(path.join(dataDir, "venv", "bin", "python"), "");
  const found = venvBackendCommand(resources, dataDir, "linux");
  expect(found?.args).toEqual(["-m", "harbor_backend"]);
});
