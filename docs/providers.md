# Providers

Harbor connects to local models, free cloud models, AI routers, and paid providers. Local is the default; no cloud call is ever made unless you explicitly enable a provider and paste your own key.

## How to configure a provider

1. Open the **Models** tab in the sidebar (Ctrl+Shift+M).
2. Scroll to **Cloud models (optional)**.
3. Select a provider, tick the notice checkbox, paste your key, and click **Test and save key**.

Keys are stored with `safeStorage` (OS-level encryption) and never written to plain text or logs.

---

## A. Local providers (no internet after download)

### Ollama (default)

- **Base URL:** `http://127.0.0.1:11434`
- **Requires key:** No
- **Install:** https://ollama.com/download
- **Pull a model:** `ollama pull qwen2.5-coder:7b`
- **Test:** Models tab → Test connection

**Troubleshooting:**
- `Ollama is not running` — start it with `ollama serve` or relaunch the Ollama app.
- `Model not found` — run `ollama pull <tag>` first.
- Custom URL: set `HARBOR_ENGINE_URL=http://127.0.0.1:11434` or edit `~/.harbor/engines.json`.

### llama.cpp server / LM Studio / vLLM / LocalAI / Jan

All use the OpenAI-compatible endpoint. Set the base URL in the **Custom / Self-hosted** provider card.

| Server | Default URL |
|---|---|
| llama.cpp | `http://127.0.0.1:8080` |
| LM Studio | `http://127.0.0.1:1234/v1` |
| vLLM | `http://127.0.0.1:8000/v1` |
| LocalAI | `http://127.0.0.1:8080/v1` |
| Jan | `http://127.0.0.1:1337/v1` |

---

## B. AI routers and gateways (OpenAI-compatible)

### OpenRouter

- **Free key:** https://openrouter.ai — no credit card required for `:free` models.
- **Free models:** `openai/gpt-oss-120b:free`, `meta-llama/llama-3.3-70b-instruct:free`, `deepseek/deepseek-r1:free`, and more.
- **Rate limits:** ~20 req/min, ~50 req/day until credits are added.

### LiteLLM proxy

- OpenAI-compatible. Set base URL to your LiteLLM instance.

### Portkey / Cloudflare AI Gateway / Vercel AI Gateway / Requesty

- All OpenAI-compatible. Use the **Custom / Self-hosted** card with the gateway URL and your key.

### Custom OpenAI-compatible

Any endpoint that speaks the OpenAI `/chat/completions` API. Set base URL, optional key, and optional custom headers in the provider card.

---

## C. Free and open model providers

All require a free API key from the provider's website. No credit card is needed for the free tier.

| Provider | Free key URL | Default model |
|---|---|---|
| Groq | https://console.groq.com | `llama-3.3-70b-versatile` |
| Cerebras | https://cloud.cerebras.ai | `llama3.3-70b` |
| SambaNova | https://cloud.sambanova.ai | `Meta-Llama-3.3-70B-Instruct` |
| Together AI | https://api.together.ai | `meta-llama/Llama-3.3-70B-Instruct-Turbo` |
| Google Gemini (free tier) | https://aistudio.google.com | `gemini-2.5-flash` |
| Mistral (free tier) | https://console.mistral.ai | `open-mistral-nemo` |
| GitHub Models | https://github.com/marketplace/models | varies |
| Hugging Face Inference | https://huggingface.co/settings/tokens | varies |
| NVIDIA NIM (free credits) | https://build.nvidia.com | varies |
| Cohere (trial) | https://dashboard.cohere.com | `command-r-08-2024` |
| Cloudflare Workers AI | https://dash.cloudflare.com | varies |
| DeepSeek API | https://platform.deepseek.com | `deepseek-chat` |

**DeepSeek local (via Ollama):** `ollama pull deepseek-r1:7b` — no key needed.

---

## D. Paid providers

Enable only after reading the provider's pricing page. Harbor shows a "uses your paid API key" badge on paid models.

| Provider | Key URL | Notes |
|---|---|---|
| OpenAI | https://platform.openai.com/api-keys | GPT-4o, o3, o4-mini |
| Anthropic | https://console.anthropic.com | Claude Opus/Sonnet/Haiku |
| Google Gemini (paid) | https://aistudio.google.com | Gemini 2.5 Pro |
| Azure OpenAI | https://portal.azure.com | Requires deployment name |
| AWS Bedrock | https://aws.amazon.com/bedrock | Requires IAM credentials |
| xAI Grok | https://console.x.ai | Grok 3 |
| Mistral (paid) | https://console.mistral.ai | Codestral, Mistral Large |

---

## Rate limits and retries

Harbor retries on HTTP 429 with exponential backoff (1 s, 2 s, 4 s, max 30 s) and shows the retry count in the status bar. A clear error message names the provider and the limit hit.

## Fallback chains

Fallback is off by default. To enable: Settings → Providers → Fallback chain. Drag providers into order. Harbor never falls back from local to cloud or from free to paid unless you explicitly put a paid provider in the chain.

## Privacy

Before any prompt is sent to a cloud provider for the first time, Harbor asks for confirmation and remembers the choice per provider. Enable **Local only** mode in Settings → Privacy to block all cloud calls.
