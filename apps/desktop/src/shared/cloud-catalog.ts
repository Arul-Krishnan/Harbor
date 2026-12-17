/** Free, OSI-licensed cloud models. Paid and restricted models are not listed. */

export interface CloudProvider {
  id: "groq" | "openrouter" | "sambanova";
  label: string;
  baseUrl: string;
  keyHint: string;
  freeNote: string;
}

export interface CloudModel {
  id: string;
  provider: CloudProvider["id"];
  apiModel: string;
  displayName: string;
  license: "Apache-2.0";
  licenseUrl: string;
  goodAt: string;
  size: string;
  freeLimit: string;
}

export const CLOUD_PROVIDERS: CloudProvider[] = [
  {
    id: "groq",
    label: "Groq free plan",
    baseUrl: "https://api.groq.com/openai/v1",
    keyHint: "Paste a Groq API key. The free plan does not need a credit card.",
    freeNote: "Standing free tier, re-checked 25 November 2026: 30 requests a minute and 1,000 a day for each listed model.",
  },
  {
    id: "openrouter",
    label: "OpenRouter free variant",
    baseUrl: "https://openrouter.ai/api/v1",
    keyHint: "Paste an OpenRouter API key. Only the :free model id is offered.",
    freeNote: "The :free variant is $0. Rate limits are about 20 requests a minute and 50 a day until the account has bought credits.",
  },
  {
    id: "sambanova",
    label: "SambaNova free tier",
    baseUrl: "https://api.sambanova.ai/v1",
    keyHint: "Paste a SambaNova API key from the free tier.",
    freeNote: "Standing free tier, re-checked 25 November 2026, for gpt-oss-120b. No payment method is required until one is linked.",
  },
];

const LICENSE = "https://huggingface.co/openai/gpt-oss-20b/raw/main/LICENSE";

export const CLOUD_MODELS: CloudModel[] = [
  {
    id: "cloud:groq:gpt-oss-20b",
    provider: "groq",
    apiModel: "openai/gpt-oss-20b",
    displayName: "gpt-oss 20B",
    license: "Apache-2.0",
    licenseUrl: LICENSE,
    goodAt: "Reasoning and coding on a free hosted copy. The weights are Apache-2.0.",
    size: "20B. Too large to download onto an 8 GB laptop.",
    freeLimit: "Groq free plan",
  },
  {
    id: "cloud:groq:gpt-oss-120b",
    provider: "groq",
    apiModel: "openai/gpt-oss-120b",
    displayName: "gpt-oss 120B",
    license: "Apache-2.0",
    licenseUrl: "https://huggingface.co/openai/gpt-oss-120b/raw/main/LICENSE",
    goodAt: "The larger gpt-oss model for harder reasoning, when the free plan has room.",
    size: "117B total, about 5B active. Not a local 8 GB model.",
    freeLimit: "Groq free plan",
  },
  {
    id: "cloud:openrouter:gpt-oss-120b",
    provider: "openrouter",
    apiModel: "openai/gpt-oss-120b:free",
    displayName: "gpt-oss 120B",
    license: "Apache-2.0",
    licenseUrl: "https://huggingface.co/openai/gpt-oss-120b/raw/main/LICENSE",
    goodAt: "Same Apache-2.0 weights through OpenRouter's free variant.",
    size: "117B total. Hosted, not downloaded.",
    freeLimit: "OpenRouter :free rate limit",
  },
  {
    id: "cloud:sambanova:gpt-oss-120b",
    provider: "sambanova",
    apiModel: "gpt-oss-120b",
    displayName: "gpt-oss 120B",
    license: "Apache-2.0",
    licenseUrl: "https://huggingface.co/openai/gpt-oss-120b/raw/main/LICENSE",
    goodAt: "Same Apache-2.0 weights on SambaNova's free tier.",
    size: "117B total. Hosted, not downloaded.",
    freeLimit: "SambaNova free tier",
  },
];

export function cloudModel(id: string): CloudModel | undefined {
  return CLOUD_MODELS.find((item) => item.id === id);
}

export function cloudProvider(id: string): CloudProvider | undefined {
  return CLOUD_PROVIDERS.find((item) => item.id === id);
}

export function chatCompletionRequest(model: CloudModel, prompt: string, key: string): { url: string; body: string } {
  const provider = cloudProvider(model.provider);
  if (!provider) throw new Error("That cloud provider is not available.");
  if (!key) throw new Error("Paste an API key before using a cloud model.");
  return {
    url: `${provider.baseUrl}/chat/completions`,
    body: JSON.stringify({
      model: model.apiModel,
      temperature: 0,
      messages: [{ role: "user", content: prompt }],
    }),
  };
}

export function redactSecrets(text: string, secrets: string[]): string {
  let next = text;
  for (const secret of secrets) {
    if (secret.length < 6) continue;
    next = next.split(secret).join("[redacted]");
  }
  return next;
}
