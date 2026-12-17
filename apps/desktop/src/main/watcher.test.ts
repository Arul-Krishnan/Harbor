import path from "node:path";
import { expect, test } from "vitest";
import { shouldIgnoreWatchPath } from "./watcher";

test("ignores paths that escape the project root", () => {
  const root = path.join("/tmp", "harbor-watch");
  expect(shouldIgnoreWatchPath(root, root)).toBe(false);
  expect(shouldIgnoreWatchPath(root, path.join(root, "src", "main.ts"))).toBe(false);
  expect(shouldIgnoreWatchPath(root, path.join(root, "..", "etc"))).toBe(true);
  expect(shouldIgnoreWatchPath(root, path.join(root, "node_modules", "left"))).toBe(true);
});
