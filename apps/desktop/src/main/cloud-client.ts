import { safeStorage } from "electron";
import { chatCompletionRequest, cloudModel, redactSecrets } from "../shared/cloud-catalog";
import { readCloudKey } from "./cloud-keys";
import { readWizard } from "./wizard-file";

export async function completeCloud(dataDir: string, modelId: string, prompt: string): Promise<{ text: string }> {
  if (!readWizard(dataDir).cloudNoticeAccepted) {
    throw new Error("Accept the cloud notice before sending code to a provider.");
  }
  const model = cloudModel(modelId);
  if (!model) throw new Error("That cloud model is not available.");
  const key = readCloudKey(dataDir, model.provider, (value) => safeStorage.decryptString(value));
  const request = chatCompletionRequest(model, prompt, key);
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: request.body,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The cloud request failed.";
    throw new Error(redactSecrets(message, [key]));
  }
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(redactSecrets(raw.slice(0, 400), [key]) || "The cloud provider rejected the request.");
  }
  const parsed = JSON.parse(raw) as { choices?: Array<{ message?: { content?: string } }> };
  return { text: parsed.choices?.[0]?.message?.content ?? "" };
}
