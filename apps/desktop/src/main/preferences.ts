import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { UiPreference } from "@harbor/contracts";

export function preferencePath(dataDir: string): string {
  return path.join(dataDir, "ui.json");
}

export function readUiPreference(dataDir: string): UiPreference {
  try {
    const parsed: unknown = JSON.parse(readFileSync(preferencePath(dataDir), "utf8"));
    if (isPreference(parsed)) {
      return parsed;
    }
  } catch {
    // First launch has no preference file.
  }
  return { theme: "dark" };
}

export function writeUiPreference(dataDir: string, preference: UiPreference): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(preferencePath(dataDir), JSON.stringify(preference), { encoding: "utf8", mode: 0o600 });
}

function isPreference(value: unknown): value is UiPreference {
  if (!value || typeof value !== "object") {
    return false;
  }
  const theme = (value as { theme?: unknown }).theme;
  return theme === "dark" || theme === "light" || theme === "hc-dark" || theme === "hc-light";
}
