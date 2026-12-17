import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CLOUD_PROVIDERS } from "../shared/cloud-catalog";

interface KeyFile {
  keys: Record<string, string>;
}

function fileFor(dataDir: string): string {
  return path.join(dataDir, "cloud-keys.json");
}

function readFile(dataDir: string): KeyFile {
  try {
    const parsed = JSON.parse(readFileSync(fileFor(dataDir), "utf8")) as KeyFile;
    if (parsed && typeof parsed.keys === "object") return { keys: parsed.keys };
  } catch {
    // A missing file means no cloud keys.
  }
  return { keys: {} };
}

export function saveCloudKey(
  dataDir: string,
  provider: string,
  key: string,
  encrypt: (value: string) => Buffer,
): void {
  if (!CLOUD_PROVIDERS.some((item) => item.id === provider)) {
    throw new Error("That provider is not available.");
  }
  const trimmed = key.trim();
  if (trimmed.length < 8) throw new Error("Paste the API key from the provider.");
  const current = readFile(dataDir);
  current.keys[provider] = encrypt(trimmed).toString("base64");
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(fileFor(dataDir), `${JSON.stringify(current)}\n`, { mode: 0o600 });
}

export function cloudKeyProviders(dataDir: string): string[] {
  return Object.keys(readFile(dataDir).keys);
}

export function readCloudKey(dataDir: string, provider: string, decrypt: (value: Buffer) => string): string {
  const encoded = readFile(dataDir).keys[provider];
  if (!encoded) throw new Error("No API key is saved for that provider.");
  return decrypt(Buffer.from(encoded, "base64"));
}

export function forgetCloudKey(dataDir: string, provider: string): void {
  const current = readFile(dataDir);
  delete current.keys[provider];
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(fileFor(dataDir), `${JSON.stringify(current)}\n`, { mode: 0o600 });
}
