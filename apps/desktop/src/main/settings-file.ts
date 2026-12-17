import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { mergeEditorSettings, type EditorSettings } from "../shared/editor-settings";

export function readUserSettings(dataDir: string): EditorSettings {
  return readSettings(path.join(dataDir, "settings.json"));
}

export function writeUserSettings(dataDir: string, value: unknown): EditorSettings {
  return writeSettings(dataDir, path.join(dataDir, "settings.json"), value);
}

export function readWorkspaceSettings(root: string): EditorSettings | null {
  const file = path.join(root, ".harbor", "settings.json");
  try {
    return mergeEditorSettings(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}

export function writeWorkspaceSettings(root: string, value: unknown): EditorSettings {
  const directory = path.join(root, ".harbor");
  return writeSettings(directory, path.join(directory, "settings.json"), value);
}

function readSettings(file: string): EditorSettings {
  try {
    return mergeEditorSettings(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return mergeEditorSettings(null);
  }
}

function writeSettings(directory: string, file: string, value: unknown): EditorSettings {
  const settings = mergeEditorSettings(value);
  mkdirSync(directory, { recursive: true });
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
  return settings;
}
