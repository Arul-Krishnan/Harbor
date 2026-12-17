import { expect, test } from "vitest";
import { PathRejected, assertSafeRelative, resolveInside } from "./path-policy";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

test("accepts a nested relative path", () => {
  expect(assertSafeRelative("src/main.ts")).toBe("src/main.ts");
  expect(assertSafeRelative("")).toBe("");
  expect(assertSafeRelative(".")).toBe("");
});

test("rejects traversal, absolute paths, and ignored folders", () => {
  expect(() => assertSafeRelative("../etc")).toThrow(PathRejected);
  expect(() => assertSafeRelative("/etc/passwd")).toThrow(PathRejected);
  expect(() => assertSafeRelative("src/../../etc")).toThrow(PathRejected);
  expect(() => assertSafeRelative("node_modules/leftpad")).toThrow(PathRejected);
  expect(assertSafeRelative("src\\main.ts")).toBe("src/main.ts");
  expect(assertSafeRelative("src\\\\app.ts")).toBe("src/app.ts");
  expect(() => assertSafeRelative("C:\\Users\\me\\secret.txt")).toThrow(PathRejected);
  expect(() => assertSafeRelative("\\\\server\\share\\file.txt")).toThrow(PathRejected);
  expect(() => assertSafeRelative("src/\0/main.ts")).toThrow(PathRejected);
});

test("resolveInside stays under the root", () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-path-"));
  expect(resolveInside(root, "src/app.ts")).toBe(path.join(root, "src", "app.ts"));
  expect(() => resolveInside(root, "../outside")).toThrow(PathRejected);
});
