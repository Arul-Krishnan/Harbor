import { useEffect, useState } from "react";
import { getDesktop } from "../../desktop/bridge";
import { CLOUD_MODELS, CLOUD_PROVIDERS } from "../../../shared/cloud-catalog";

const recommended = [
  { role: "Coder", tag: "qwen2.5-coder:7b", text: "Writes and edits code. About 4.7 GB. The default on an 8 GB laptop." },
  { role: "Planner and reviewer", tag: "qwen3:4b", text: "Plans and reviews. About 2.8 GB. Harbor unloads the coder before this one loads." },
  { role: "Router", tag: "qwen3:0.6b", text: "Picks a role for a short question. About 0.5 GB, and it can stay loaded." },
  { role: "Embeddings", tag: "nomic-embed-text", text: "Searches your project. About 274 MB. Apache-2.0." },
];

export function ModelWizard({ onClose }: { onClose: () => void }) {
  const [ram, setRam] = useState("Checking this computer…");
  const [ollama, setOllama] = useState("Checking Ollama…");
  const [advanced, setAdvanced] = useState(false);
  const [ollamaUrl, setOllamaUrl] = useState("http://127.0.0.1:11434");
  const [llamaUrl, setLlamaUrl] = useState("http://127.0.0.1:8080");
  const [vllmUrl, setVllmUrl] = useState("http://127.0.0.1:8000");
  const [progress, setProgress] = useState<string[]>([]);
  const [provider, setProvider] = useState("groq");
  const [key, setKey] = useState("");
  const [cloudNote, setCloudNote] = useState("");
  const [notice, setNotice] = useState(false);

  useEffect(() => {
    void getDesktop().machineProfile().then((profile) => {
      const gb = (profile.ramBytes / 1024 ** 3).toFixed(1);
      setRam(`${gb} GB RAM${profile.gpu ? `, GPU ${profile.gpu}` : ", no NVIDIA GPU reported"}. Profile: ${profile.tier}.`);
    });
    void getDesktop().backendRequest({ method: "GET", path: "/api/v1/models/ollama" }).then((result) => {
      const body = result.body as { running?: boolean; guidance?: string; installed?: boolean };
      setOllama(body.running ? "Ollama is running." : body.guidance || "Ollama is not running.");
    }).catch(() => setOllama("The local service is not connected, so model downloads wait."));
  }, []);

  async function downloadRecommended(includeDeepseek: boolean): Promise<void> {
    const tags = recommended.map((item) => item.tag);
    if (includeDeepseek) tags.push("deepseek-r1:7b");
    for (const tag of tags) {
      setProgress((current) => [...current, `Starting ${tag}`]);
      const started = await getDesktop().backendRequest({ method: "POST", path: "/api/v1/models/ollama/pull", body: { tag } });
      const body = started.body as { id?: string; message?: string };
      setProgress((current) => [...current, body.message || `${tag} queued`]);
    }
  }

  async function saveEngines(): Promise<void> {
    await getDesktop().backendRequest({
      method: "PUT",
      path: "/api/v1/models/engines",
      body: { ollamaUrl, llamaCppUrl: llamaUrl, vllmUrl },
    });
    setProgress((current) => [...current, "Saved engine addresses."]);
  }

  async function testCloud(): Promise<void> {
    if (!notice) {
      setCloudNote("Tick the notice first. A cloud model sends the prompt to that provider.");
      return;
    }
    await getDesktop().writeWizard({ cloudNoticeAccepted: true });
    await getDesktop().saveCloudKey(provider, key);
    setKey("");
    const model = CLOUD_MODELS.find((item) => item.provider === provider);
    if (!model) return;
    try {
      const result = await getDesktop().completeCloud(model.id, "Reply with the single word ok.");
      setCloudNote(result.text || "The provider answered.");
    } catch (error) {
      setCloudNote(error instanceof Error ? error.message : "The test failed.");
    }
  }

  return (
    <div className="absolute inset-0 z-30 overflow-auto bg-canvas/95 p-6" data-testid="model-wizard">
      <div className="mx-auto max-w-2xl rounded-md border border-line bg-editor p-5 text-sm">
        <p className="text-xs uppercase tracking-[0.16em] text-accent">First run</p>
        <h2 className="mt-1 text-xl font-semibold">Choose your AI models</h2>
        <p className="mt-2 text-muted" data-testid="wizard-machine">{ram}</p>
        <p className="mt-1 text-muted" data-testid="wizard-ollama">{ollama}</p>
        <p className="mt-3">On an 8 GB laptop, Harbor recommends four local models. Nothing downloads until you ask.</p>
        <ul className="mt-3 space-y-2">
          {recommended.map((item) => (
            <li key={item.tag}>
              <span className="font-medium">{item.role}</span>
              <span className="text-muted"> · {item.tag}. {item.text}</span>
            </li>
          ))}
          <li>
            <span className="font-medium">Optional reasoning</span>
            <span className="text-muted"> · deepseek-r1:7b. MIT. Clearer reasoning, and it swaps with the coder.</span>
          </li>
        </ul>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="rounded bg-accent px-3 py-1 text-white" onClick={() => void downloadRecommended(false)}>
            Download recommended
          </button>
          <button type="button" className="rounded border border-line px-3 py-1" onClick={() => void downloadRecommended(true)}>
            Also download DeepSeek-R1 7B
          </button>
          <button type="button" className="rounded border border-line px-3 py-1" onClick={() => void getDesktop().backendRequest({ method: "POST", path: "/api/v1/models/ollama/start" })}>
            Start Ollama
          </button>
        </div>
        {progress.length > 0 ? (
          <ul className="mt-3 text-xs" data-testid="wizard-progress">
            {progress.map((line) => <li key={line}>{line}</li>)}
          </ul>
        ) : null}
        <button type="button" className="mt-4 text-xs text-accent" onClick={() => setAdvanced((value) => !value)}>
          {advanced ? "Hide advanced" : "Advanced engine addresses"}
        </button>
        {advanced ? (
          <div className="mt-2 grid gap-2">
            <label>Ollama URL <input aria-label="Ollama URL" className="ml-2 h-8 rounded border border-line bg-canvas px-2" value={ollamaUrl} onChange={(event) => setOllamaUrl(event.target.value)} /></label>
            <label>llama.cpp URL <input aria-label="llama.cpp URL" className="ml-2 h-8 rounded border border-line bg-canvas px-2" value={llamaUrl} onChange={(event) => setLlamaUrl(event.target.value)} /></label>
            <label>vLLM URL <input aria-label="vLLM URL" className="ml-2 h-8 rounded border border-line bg-canvas px-2" value={vllmUrl} onChange={(event) => setVllmUrl(event.target.value)} /></label>
            <button type="button" className="w-fit rounded border border-line px-2 py-1" onClick={() => void saveEngines()}>Save addresses</button>
          </div>
        ) : null}
        <section className="mt-6 border-t border-line pt-4" data-testid="cloud-setup">
          <h3 className="font-semibold">Optional cloud model</h3>
          <p className="mt-1 text-muted">Off unless you add a key. Harbor never switches from a local model to a cloud model by itself. Only free Apache-2.0 gpt-oss copies are listed.</p>
          <label className="mt-2 block">
            Provider
            <select aria-label="Cloud provider" data-testid="cloud-provider" className="ml-2 rounded border border-line bg-canvas px-2 py-1" value={provider} onChange={(event) => setProvider(event.target.value)}>
              {CLOUD_PROVIDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <p className="mt-2 text-xs text-muted">{CLOUD_PROVIDERS.find((item) => item.id === provider)?.freeNote}</p>
          <ul className="mt-2 text-xs">
            {CLOUD_MODELS.filter((model) => model.provider === provider).map((model) => (
              <li key={model.id}>
                <span className="rounded bg-accent/15 px-1 text-[10px] uppercase">Cloud</span> {model.displayName} · {model.license}. {model.goodAt}
              </li>
            ))}
          </ul>
          <label className="mt-2 block">
            <input type="checkbox" checked={notice} onChange={(event) => setNotice(event.target.checked)} /> Sending a prompt to a cloud model uploads that prompt to the provider.
          </label>
          <label className="mt-2 block">
            API key
            <input aria-label="Cloud API key" type="password" className="ml-2 h-8 w-64 rounded border border-line bg-canvas px-2" value={key} onChange={(event) => setKey(event.target.value)} />
          </label>
          <button type="button" className="mt-2 rounded border border-line px-2 py-1" onClick={() => void testCloud()}>Test and save key</button>
          {cloudNote ? <p className="mt-2 text-xs" data-testid="cloud-note">{cloudNote}</p> : null}
        </section>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="rounded border border-line px-3 py-1" onClick={onClose}>Not now</button>
          <button
            type="button"
            className="rounded bg-accent px-3 py-1 text-white"
            onClick={() => {
              void getDesktop().writeWizard({ completed: true });
              onClose();
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
