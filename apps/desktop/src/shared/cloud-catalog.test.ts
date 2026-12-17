import { expect, test } from "vitest";
import { CLOUD_MODELS, CLOUD_PROVIDERS, chatCompletionRequest, redactSecrets } from "./cloud-catalog";

test("lists only Apache-2.0 free cloud models", () => {
  expect(CLOUD_MODELS.length).toBeGreaterThan(0);
  for (const model of CLOUD_MODELS) {
    expect(model.license).toBe("Apache-2.0");
    expect(model.licenseUrl).toContain("LICENSE");
    expect(model.id.startsWith("cloud:")).toBe(true);
    expect(CLOUD_PROVIDERS.some((provider) => provider.id === model.provider)).toBe(true);
    const haystack = `${model.id} ${model.apiModel} ${model.displayName}`.toLowerCase();
    expect(haystack).not.toContain("llama");
    expect(haystack).not.toContain("gemma");
  }
});

test("keeps the API key out of the request body and out of errors", () => {
  const model = CLOUD_MODELS[0];
  if (!model) throw new Error("missing model");
  const key = "sk-test-secret-value";
  const request = chatCompletionRequest(model, "hello", key);
  expect(request.body).not.toContain(key);
  expect(request.url.startsWith("https://")).toBe(true);
  expect(redactSecrets(`failed with ${key}`, [key])).toBe("failed with [redacted]");
});
