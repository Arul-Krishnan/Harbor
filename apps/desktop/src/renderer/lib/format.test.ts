import { expect, test } from "vitest";
import { formatBytes, formatOpened } from "./format";
import { flattenTree } from "./tree";
import type { DirectoryEntry } from "@harbor/contracts";

test("formats sizes and recent times", () => {
  expect(formatBytes(12)).toBe("12 B");
  expect(formatBytes(2048)).toBe("2.0 KB");
  expect(formatBytes(null)).toBe("—");
  const now = Date.parse("2026-11-25T12:00:00Z");
  expect(formatOpened("2026-11-25T11:59:30Z", now)).toBe("Just now");
  expect(formatOpened("2026-11-25T11:00:00Z", now)).toBe("1 hr ago");
});

test("flattens only expanded directories", () => {
  const readme: DirectoryEntry = {
    name: "README.md",
    relativePath: "README.md",
    kind: "file",
    size: 4,
    modifiedAt: null,
  };
  const src: DirectoryEntry = {
    name: "src",
    relativePath: "src",
    kind: "directory",
    size: null,
    modifiedAt: null,
  };
  const main: DirectoryEntry = {
    name: "main.ts",
    relativePath: "src/main.ts",
    kind: "file",
    size: 8,
    modifiedAt: null,
  };
  const collapsed = flattenTree({ "": { entries: [src, readme], loading: false }, src: { entries: [main], loading: false } }, new Set());
  expect(collapsed.map((node) => node.entry.name)).toEqual(["src", "README.md"]);
  const expanded = flattenTree(
    { "": { entries: [src, readme], loading: false }, src: { entries: [main], loading: false } },
    new Set(["src"]),
  );
  expect(expanded.map((node) => node.entry.name)).toEqual(["src", "main.ts", "README.md"]);
  expect(expanded[1]?.depth).toBe(1);
});
