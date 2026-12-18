import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { listDirectory } from "./directory-listing";
import { PathRejected } from "../shared/path-policy";

/** On Windows without Developer Mode, symlinkSync throws EPERM. */
function canSymlink(): boolean {
  if (process.platform !== "win32") return true;
  try {
    const tmp = mkdtempSync(path.join(tmpdir(), "harbor-symtest-"));
    symlinkSync(tmp, path.join(tmp, "self"), "dir");
    return true;
  } catch {
    return false;
  }
}
const SYMLINK_OK = canSymlink();

test("lists files lazily and hides ignored directories", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-list-"));
  writeFileSync(path.join(root, "README.md"), "hello");
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src", "main.ts"), "export {}");
  mkdirSync(path.join(root, "node_modules"));
  writeFileSync(path.join(root, "node_modules", "secret.js"), "nope");

  const listing = await listDirectory(root, "");
  expect(listing.entries.map((entry) => entry.name)).toEqual(["src", "README.md"]);
  const nested = await listDirectory(root, "src");
  expect(nested.entries.map((entry) => entry.name)).toEqual(["main.ts"]);
  await expect(listDirectory(root, "node_modules")).rejects.toBeInstanceOf(PathRejected);
  await expect(listDirectory(root, "../")).rejects.toBeInstanceOf(PathRejected);
});

test("does not follow a symlink out of the project", async () => {
  if (!SYMLINK_OK) return; // skip on Windows without Developer Mode
  const root = mkdtempSync(path.join(tmpdir(), "harbor-link-"));
  const outside = mkdtempSync(path.join(tmpdir(), "harbor-outside-"));
  writeFileSync(path.join(outside, "secret.txt"), "secret");
  symlinkSync(outside, path.join(root, "linked"), "dir");

  const listing = await listDirectory(root, "");
  expect(listing.entries).toEqual([
    expect.objectContaining({ name: "linked", kind: "symlink" }),
  ]);
  await expect(listDirectory(root, "linked")).rejects.toBeInstanceOf(PathRejected);
});
