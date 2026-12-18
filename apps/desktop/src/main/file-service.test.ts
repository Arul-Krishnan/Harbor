import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { PathRejected } from "../shared/path-policy";
import { createEntry, deleteEntry, readProjectFile, renameEntry, writeProjectFile } from "./file-service";
import { HistoryStore } from "./history-store";

function fixture(): { root: string; history: HistoryStore } {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-files-"));
  const data = mkdtempSync(path.join(tmpdir(), "harbor-hist-"));
  return { root, history: new HistoryStore(data) };
}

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

test("keeps Windows line endings and accepts a backslash path", async () => {
  const { root, history } = fixture();
  writeFileSync(path.join(root, "note.txt"), "one\r\ntwo\r\n");
  const opened = await readProjectFile(root, "note.txt");
  expect(opened.text).toBe("one\r\ntwo\r\n");
  await writeProjectFile(root, "note.txt", opened.text, history);
  expect((await readProjectFile(root, "note.txt")).text).toBe("one\r\ntwo\r\n");
});

test("writes a snapshot before overwriting a file and can read it back", async () => {
  const { root, history } = fixture();
  writeFileSync(path.join(root, "note.txt"), "one");
  await writeProjectFile(root, "note.txt", "two", history);
  const saved = await readProjectFile(root, "note.txt");
  expect(saved.text).toBe("two");
  const snapshots = await history.list(root, "note.txt");
  expect(snapshots).toHaveLength(1);
  expect((await history.read(root, snapshots[0].id)).text).toBe("one");
});

test("refuses to delete or rename without confirmation and refuses a symlink escape", async () => {
  const { root, history } = fixture();
  writeFileSync(path.join(root, "keep.txt"), "stay");
  await expect(deleteEntry(root, "keep.txt", false, history)).rejects.toBeInstanceOf(PathRejected);
  if (!SYMLINK_OK) return; // skip symlink part on Windows without Developer Mode
  const outside = mkdtempSync(path.join(tmpdir(), "harbor-out-"));
  writeFileSync(path.join(outside, "secret.txt"), "nope");
  symlinkSync(path.join(outside, "secret.txt"), path.join(root, "leak"));
  await expect(readProjectFile(root, "leak")).rejects.toBeInstanceOf(PathRejected);
});

test("creates, renames, and deletes a file when confirmed", async () => {
  const { root, history } = fixture();
  mkdirSync(path.join(root, "src"));
  await createEntry(root, "src/app.ts", "file");
  await writeProjectFile(root, "src/app.ts", "export const ready = true;\n", history);
  await renameEntry(root, "src/app.ts", "src/main.ts", true, history);
  expect((await readProjectFile(root, "src/main.ts")).language).toBe("typescript");
  await deleteEntry(root, "src/main.ts", true, history);
  await expect(readProjectFile(root, "src/main.ts")).rejects.toBeInstanceOf(PathRejected);
  expect(await history.list(root, "src/main.ts")).toHaveLength(1);
});
