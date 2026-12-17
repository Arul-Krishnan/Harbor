# Phase 5 feedback report

Review date: 2026-11-25. Scope: the LangGraph orchestrator, the agent registry, and the Agents screen on the notes sample. The window used `HARBOR_PROVIDER=fake`. No cloud model was called.

## Hands-on

The notes sample was copied to a temp folder. The Agents activity registered `planner` and `writer`, ran the notes workflow, and stopped at “waiting-approval: Accept the notes plan?”. Approve then showed “succeeded”. Screenshots: `phase5-01-approval.png`, `phase5-02-succeeded.png`. `phase5-01-stale-label.png` is the same approval screen before the status-bar copy fix.

The review window and the automated tests used `FakeModel`, which returns a fixed JSON object and fixed token counts. `build_model` accepts `ollama` and `llama.cpp` and refuses any other provider with HTTP 409.

After that review, Ollama 0.40.18 was installed and `qwen3:0.6b` was pulled. `OllamaEngine.generate` on `http://127.0.0.1:11434` returned a live completion (31 prompt tokens, 159 completion tokens) in about 4 seconds. That call did not go through the fake provider. llama.cpp was not installed, so that engine was not smoked.

## Scanners

- ESLint on `apps/desktop`: no findings.
- Ruff and Pyright: no findings after the graph and route fixes.
- Gitleaks 8.28.0 on git history: 10 commits, no leaks. A `--no-git` scan of the worktree reported 4 `generic-api-key` hits inside `apps/desktop/release/*/resources/app.asar` on the identifiers `FourKeyMap` and `SequencerByKey`. Those are packaged library names, not credentials, and `release/` is gitignored.
- OpenGrep 2.0.0 with `harbor.yml` on the orchestration, agents view, Phase 5 e2e, and workflow tests: no findings.
- Trivy 0.76.2 without dev dependencies: no findings. With dev dependencies: the same two MEDIUM `CVE-2026-118764` `minimatch` hits accepted in Phase 1 finding F5 (packager only, versions 10.2.6 and 9.0.9, fixed version 11.0.1).

## Findings

### P5-1 — Medium — fixed

- File: `apps/backend/src/harbor_backend/orchestration/graph.py`
- Line: 110
- Evidence: dropping the in-memory graph and resuming used to set `succeeded` or `cancelled` on the saved JSON. A step after the approval never ran, and the model was not consulted again.
- Recommendation: rebuild the LangGraph from the saved steps, keep the saved token counts, skip finished steps, and continue.
- Status: fixed. `test_crash_recovery_continues_the_saved_graph` drops memory, approves, and checks that `closer` runs and `promptTokens` increases.

### P5-2 — Medium — fixed

- File: `apps/backend/src/harbor_backend/orchestration/graph.py`
- Line: 147
- Evidence: an approval step had a normal edge to the next step, so Reject still ran the following agent.
- Recommendation: route a rejected approval to the graph end.
- Status: fixed. `test_delegate_shares_context_and_rejection_stops_the_next_agent` rejects and asserts `closer` is absent and the token count is unchanged.

### P5-3 — Low — fixed

- File: `apps/desktop/src/renderer/features/shell/StatusBar.tsx`
- Line: 24
- Evidence: the approval screenshot showed “Offline-ready · Phase 1”. The welcome screen said agents were not wired in yet, and About described a Phase 1 shell.
- Recommendation: describe the build that is actually running.
- Status: fixed. The status bar says “Offline-ready · Local models only”. `StatusBar.test.tsx` and `WelcomeScreen.test.tsx` lock that copy. The refreshed approval screenshot shows the new label.

### P5-4 — Low — fixed

- File: `apps/backend/src/harbor_backend/api.py`
- Line: 32
- Evidence: `GET /api/v1/meta` still reported `model-download` as not implemented after Phase 3.
- Recommendation: mark that network step implemented and leave scanner-database updates unimplemented.
- Status: fixed. `test_meta` asserts `model-download` is true and `vulnerability-db-update` is false.

### P5-5 — Low — accepted

- File: `apps/backend/src/harbor_backend/orchestration/graph.py`
- Line: 275
- Evidence: a `parallel` step calls each agent in order and merges one shared context. The low-tier profile loads one local model at a time, so two agents are not loaded together.
- Recommendation: keep the serialized fan-in. Do not load a second large model to imitate concurrency.
- Status: accepted.

## Counts

| | |
| --- | --- |
| Findings | 5 |
| Fixed | 4 |
| Accepted | 1 |
| Open high | 0 |

## Tests

`pnpm check` passed: ESLint, Ruff, tsc, Pyright, Vitest 11 renderer + 25 main, pytest 40, Electron build, and 4 Playwright tests (dogfood, phase review, phase 5, smoke).
