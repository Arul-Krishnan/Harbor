# Security and Model Rules

## Non-Negotiable Security Rules

These rules are enforced in code and must never be weakened by any agent, prompt, or refactor.

### Backend Binding

- The FastAPI backend **must** bind to `127.0.0.1` only. `config.py:assert_bind_host` enforces this at startup.
- `HARBOR_ALLOW_REMOTE=1` is the only override and must never be set in production or CI without explicit documentation.
- Never add a route, middleware, or CORS header that allows cross-origin requests from non-loopback origins.
- The WebSocket endpoint requires the same bearer token as HTTP routes.

### Ollama / Local Engine

- Ollama default URL: `http://localhost:11434` (loopback). Never expose it on `0.0.0.0` or a LAN address.
- `config.py:Settings.engine_url` defaults to `http://127.0.0.1:11434`. Never change this default.
- Never add a feature that proxies Ollama to the renderer or to any external client.
- Model IDs and filesystem paths for weights are **never** hardcoded in source — they come from the catalog (`apps/backend/src/harbor_backend/catalog/`) or user config.

### Cloud Model Policy

- Harbor is local-first. Cloud providers are **opt-in only**, disabled by default (`provider = "none"` in `config.py`).
- Never auto-fallback from a local model to a cloud model. If the local model is unavailable, surface an error to the user.
- Before sending any code, file content, or prompt to a cloud provider, the user must have:
  1. Explicitly enabled the provider in Settings.
  2. Pasted their own API key.
  3. Confirmed per-project consent if the project contains sensitive data.
- The guard is implemented in `apps/backend/src/harbor_backend/providers/guard.py`. Never bypass it.
- `config.py:Settings.local_only = True` blocks all outbound network calls. Respect this flag in every new provider integration.

### API Key Storage

- API keys are stored using Electron `safeStorage` (AES-256 via OS keychain) in the main process: `apps/desktop/src/main/cloud-keys.ts`.
- On Windows, `safeStorage` uses the Windows Data Protection API (DPAPI). Never store keys in `localStorage`, `sessionStorage`, plain files, or environment variables that persist to disk.
- Never log API keys, bearer tokens, or any secret. The `Settings` model uses `repr=False` on the `token` field — maintain this on any new secret field.
- Never include secrets in error messages, SSE events, or WebSocket payloads.

### Outbound Network Restriction

- Outbound HTTP from the backend is restricted to: the configured `engine_url` (Ollama/local), explicitly enabled cloud provider endpoints, and package registries during setup only.
- Never add an HTTP call to an arbitrary URL derived from user input without validation against the configured provider list.
- The renderer cannot make direct HTTP calls to the backend URL — all traffic is proxied through Electron main (`apps/desktop/src/main/backend-proxy.ts`).

### Source Code Privacy

- Never log file contents, user prompts, or diff output at INFO level or above. DEBUG level is acceptable for local development only.
- Never include file contents in error reports sent to any external service.
- The `logging_config.py` must never be modified to increase verbosity for secrets-adjacent fields.

### Content Security Policy

- The renderer CSP is set in `apps/desktop/src/main/index.ts`. Never relax `script-src`, `connect-src` (loopback only), or `object-src`.
- `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true` on all `BrowserWindow` instances. Never change these.
