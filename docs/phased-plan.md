# Phased plan

Each phase is done only when its acceptance criteria pass on a running build. Later phases must not be described as complete until they have code and tests.

A phase does not start by stubbing the next one. Reserved directories hold a `PHASE.md` and no imports.

## Phase 1 — Desktop foundation and project explorer

Implemented.

Acceptance:

- `pnpm dev` opens an Electron window with an activity bar, resizable sidebar, editor column, bottom panel, status bar, command palette, and dark/light themes.
- Welcome lists recent folders from the API and can open a local directory without Git.
- The explorer lazy-loads directories, ignores heavy folders, rejects path escape, and updates when files change.
- Recent projects survive a restart in SQLite. Missing folders are marked unavailable.
- `GET /api/v1/health` and the authenticated websocket work on `127.0.0.1` only by default.
- Renderer unit tests, main-process policy tests, pytest, lint, and typecheck pass. The Electron smoke test opens a folder and sees it again in Recent.

## Phase 2 — Monaco, terminal, and file management

Implemented in the desktop app.

Acceptance:

- Monaco opens, edits, and saves text files with syntax highlighting, a minimap, and unsaved-change tracking.
- Diagnostics, formatting, go to definition, references, and rename work through a language server where one is configured.
- Find and replace runs across the open project.
- An integrated terminal runs inside a sandbox with timeouts. It does not execute model-written commands on the host.
- Every edit can be diffed and reverted. Closing a dirty file asks first.

## Phase 3 — Model manager and downloads

Implemented. The catalog file remains the only model list. A download runs only for an artifact URL in that file, can pause and resume, checks SHA-256, and installs under the Harbor data directory. Assignments are stored in SQLite. The curated catalog does not publish weight URLs yet, so the IDE does not fetch a model by itself. Live RAM and VRAM appear when an engine reports them.

Acceptance:

- A catalog file, not source constants, lists models with capability, context, quantization, RAM/VRAM, license class, and commercial-use flag.
- Search and filter cover coding, reasoning, lightweight, embedding, and vision.
- Download shows progress, pause, resume, checksum verification, install, and confirmed delete.
- The default, per-agent, per-project, and fallback assignments are stored locally.
- The UI shows the loaded model and current RAM/VRAM when the engine reports them.
- No control can select a cloud model. Downloads are labeled as the network step they are.

## Phase 4 — Provider abstraction and switching

Implemented for Ollama and llama.cpp. Callers use `open_engine` and `EngineSession`. A non-loopback URL is rejected unless the operator sets the override. Tests talk to a local fake engine, not a network model.

Acceptance:

- `ModelProvider` is implemented for at least two of Ollama, llama.cpp, vLLM, and Transformers.
- Agents and the UI call the interface only.
- Switching models does not restart the IDE when the engine supports it, and reports a clear error when it does not.
- A non-loopback endpoint is rejected unless the operator sets the documented override.
- Tests fake the provider. They do not call a network model.

## Phase 5 — LangGraph orchestrator and registry

Implemented. Agents are stored in SQLite. Workflows run through LangGraph and call `build_model`, which accepts `fake`, `ollama`, or `llama.cpp`. Parallel steps share context and run one agent at a time, because the low-tier profile loads one local model. Crash recovery rebuilds the graph from the saved task and skips finished steps.

Acceptance:

- The registry stores id, name, role, description, system prompt, model assignment, tools, skills, permissions, timeout, retries, token budget, and output schema.
- A workflow can run sequential, parallel, and conditional steps, delegate, share context, persist task state, retry, and stop at a human approval.
- Token and runtime counters are recorded locally.
- An agent permission set cannot grant `network` or `approveOwnChanges`.
- Crash recovery reloads persisted task state.

## Phase 6 — Development agents

Implemented. Nine local agents register from reviewed prompts. On the notes sample they produce a plan, a design note, and a proposed patch, then stop for a human approval. The backend agent writes the patch and cannot approve it. Tests use the fake provider.

Acceptance:

- Project manager, architect, senior developer, backend, frontend, database, bug fix, unit test, and documentation agents run with reviewed prompts.
- A fixture project produces a plan, a design note, and a proposed patch.
- The producing agent is not the approver.
- Tests assert the routing and the schema of outputs, not a golden paragraph from a live model, unless a local model is explicitly installed for that test.

## Phase 7 — Indexing and local RAG

Implemented. A scan stores languages, manifests, symbols, import edges, and AST-bounded chunks with path and line numbers. Hybrid search returns at most 6000 characters. The embedding model id comes from the catalog (`qwen3-embedding-8b`). Tests use a deterministic local embedder. No smaller embedding checkpoint had a readable LICENSE file, so none was added.

Acceptance:

- A scan records languages, manifests, symbols, and a dependency graph.
- Chunks follow AST boundaries and keep path plus line numbers.
- Hybrid search returns a bounded context. The full tree is never sent to a model.
- Embeddings are computed by a local embedding model selected from the catalog.
- A large fixture repository stays under a documented context budget.

## Phase 8 — Review and security agents

Implemented. Code review, security, business logic, and performance read a bounded index plus any scanner rows the caller already stored. Each agent uses its catalog model. A security note with empty evidence is stored as a hypothesis (`needs-evidence`) from the agent, not as a scanner result.

Acceptance:

- Code review, security, business-logic, and performance agents read the project and any scanner rows.
- Findings use the shared schema: severity, location, evidence, impact, recommendation, confidence, and validation status.
- A security finding without evidence is stored as a hypothesis, not as a confirmed scanner result.

## Phase 9 — Independent scanners

Implemented. Gitleaks, OpenGrep, and Trivy run as their own processes. SpotBugs and the other missing tools are stored as skipped. CodeQL, Semgrep registry use, and SonarQube stay off until the license caveat is acknowledged. Scanner rows come only from tool output.

Acceptance:

- Each enabled scanner runs as its own process. The model does not create `ScannerResult` rows.
- Stored fields include scanner name, version, rule id, file, line, severity, evidence, and execution status.
- Missing tools are reported as skipped, not as a clean bill of health.
- License caveats from `docs/licensing.md` are shown before a scanner is enabled, especially CodeQL and Semgrep rule packs.

## Phase 10 — Testing and RCA

Implemented for pytest, which runs through an allowlisted command with a timeout and a CPU limit. JUnit, Mockito, Jest, Testing Library, and Playwright are on the same allowlist and are stored as skipped when their executable is absent. RCA must cite the failing test name and the finding ids it was given.

Acceptance:

- The test agent can request JUnit, Mockito, Jest, Testing Library, pytest, or Playwright runs through the sandbox.
- Results include pass, fail, and duration. Failures feed the RCA agent.
- RCA output cites the failing test and the related finding ids.

## Phase 11 — Technical lead and reports

Implemented. The lead drops a claim with no evidence, keeps the higher severity when two rows match, and returns rejected work with status `returned`. Accepted rows wait for the person. PDF, HTML, and JSON are built from those stored rows. A development agent cannot be the approver.

Acceptance:

- The lead deduplicates findings, drops unsupported claims, and sets severity.
- Rejected work returns to the bug fixer. Accepted work waits for the person using Harbor.
- A report exports PDF, HTML, and JSON containing only stored findings and scanner rows.
- Dev agents still cannot approve themselves.

## Phase 12 — Hardening and packaging

Partly implemented. Delete, install, migrate, network, and deploy require confirmation. Test commands are allowlisted, timed, and CPU-capped. The UI says when Docker or Podman is absent. Linux AppImage and the Windows portable zip are built here. An NSIS installer is produced only when `makensis` can build one on this machine. `docker/` stays reserved. Windows was not executed.

Acceptance:

- Windows and Linux installers or packages start the desktop and the local API offline after models and tools the user chose are present.
- Resource limits, command allowlists, snapshot/rollback, and approval prompts cover delete, dependency install, migrations, network, and deploy.
- Container isolation is used where the host platform provides it, and the UI says when it does not.
- A packaged build has the same tests as development plus an install smoke test on each supported OS.
