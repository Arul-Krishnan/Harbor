import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { cloudKeyProviders, readCloudKey, saveCloudKey } from "./cloud-keys";

test("stores a cloud key as ciphertext and never returns the raw key from the file list", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "harbor-keys-"));
  const secret = "sk-live-example-key";
  saveCloudKey(dir, "groq", secret, (value) => Buffer.from(`enc:${value}`));
  expect(cloudKeyProviders(dir)).toEqual(["groq"]);
  expect(JSON.stringify(cloudKeyProviders(dir))).not.toContain(secret);
  expect(readCloudKey(dir, "groq", (value) => value.toString("utf8").slice(4))).toBe(secret);
});
