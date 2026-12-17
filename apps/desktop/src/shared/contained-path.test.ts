import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { PathRejected } from "./path-policy";
import { resolveContained } from "./contained-path";

test("rejects a symlink whose target leaves the project", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-link-"));
  const outside = path.join(root, "..", `outside-${path.basename(root)}`);
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(outside, "secret.txt"), "nope");
  symlinkSync(path.join(outside, "secret.txt"), path.join(root, "leak"));
  await expect(resolveContained(root, "leak")).rejects.toBeInstanceOf(PathRejected);
});

test("allows a symlink that stays inside the project", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-link-in-"));
  writeFileSync(path.join(root, "note.txt"), "ok");
  symlinkSync(path.join(root, "note.txt"), path.join(root, "alias.txt"));
  const resolved = await resolveContained(root, "alias.txt");
  expect(resolved).toBe(path.join(root, "note.txt"));
});
