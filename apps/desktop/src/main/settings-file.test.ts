import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { readWorkspaceSettings, writeUserSettings, writeWorkspaceSettings } from "./settings-file";

test("workspace settings stay absent until they are saved", () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-settings-"));
  try {
    expect(readWorkspaceSettings(root)).toBeNull();
    const saved = writeWorkspaceSettings(root, { fontSize: 18, tabSize: 4 });
    expect(saved.fontSize).toBe(18);
    expect(readWorkspaceSettings(root)?.tabSize).toBe(4);
    const user = writeUserSettings(root, { zoomFactor: 1.5 });
    expect(user.zoomFactor).toBe(1.5);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
