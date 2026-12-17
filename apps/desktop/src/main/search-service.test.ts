import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { HistoryStore } from "./history-store";
import { replaceInProject, searchProject } from "./search-service";

test("finds text and replaces it across the project", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-search-"));
  mkdirSync(path.join(root, "src"));
  mkdirSync(path.join(root, "node_modules"));
  writeFileSync(path.join(root, "src", "app.py"), "print('harbor')\n");
  writeFileSync(path.join(root, "node_modules", "skip.py"), "print('harbor')\n");
  const found = await searchProject(root, { query: "harbor" });
  expect(found.matches.map((match) => match.relativePath)).toEqual(["src/app.py"]);
  const history = new HistoryStore(mkdtempSync(path.join(tmpdir(), "harbor-search-hist-")));
  const replaced = await replaceInProject(root, { query: "harbor" }, "local", true, history);
  expect(replaced).toBe(1);
  const again = await searchProject(root, { query: "local" });
  expect(again.matches[0]?.preview).toContain("local");
  expect((await history.list(root, "src/app.py")).length).toBe(1);
});
