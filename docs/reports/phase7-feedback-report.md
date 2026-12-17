# Phase 7 feedback report

Review date: 2026-11-25. Scope: indexing and bounded retrieval on the notes sample. The window used `HARBOR_EMBEDDER=fake`. No cloud model was called.

## Hands-on

Index this folder recorded markdown, Python, and TypeScript, 9 chunks, and the catalog model `qwen3-embedding-8b` with the fake embedder. Search for “Ship Harbor” returned `backend/app.py:14-17` and did not dump a second copy of the tree into the editor. Screenshots: `phase7-01-index.png`, `phase7-02-search.png`.

The context budget is 6000 characters (`CONTEXT_BUDGET_CHARS`). A 31-file fixture searched with an 80 character budget stayed inside that cap and left the other files out.

## Embeddings

The catalog embedding model is still Qwen3-Embedding 8B because its checkpoint `LICENSE` file is Apache-2.0. These URLs returned 404 on this run, so they were not added and were not pulled:

- `https://huggingface.co/Qwen/Qwen3-Embedding-0.6B/raw/main/LICENSE`
- `https://huggingface.co/nomic-ai/nomic-embed-text-v1.5/raw/main/LICENSE`
- `https://huggingface.co/BAAI/bge-small-en-v1.5/raw/main/LICENSE`

Real embedding inference did not run. The 8B weights were not downloaded. Tests and the window used the deterministic local embedder, which still records the catalog model id. An Ollama `/api/embed` stand-in on loopback proved the client sends that model id.

`qwen3:0.6b` remains available for generation. It is not an embedding model.

## Scanners

OpenGrep 2.0.0 with `harbor.yml` on the indexing package, the Index view, and the Phase 7 e2e: no findings. ESLint, Ruff, and Pyright were clean in `pnpm check`.

## Findings

### P7-1 — Medium — fixed

- File: `apps/backend/src/harbor_backend/indexing/search.py`
- Line: 25
- Evidence: joining chunk texts with a newline made `usedChars` 81 when the budget was 80, so the context string could pass the cap.
- Recommendation: count the separator before accepting the next chunk.
- Status: fixed. `test_index_records_symbols_and_stays_inside_the_budget` asserts `usedChars <= 80` and that `secret_other_file` is absent.

## Counts

| | |
| --- | --- |
| Findings | 1 |
| Fixed | 1 |
| Accepted | 0 |
| Open high | 0 |

## Tests

`pnpm check` passed: Vitest 11 renderer + 25 main, pytest 45, and 6 Playwright tests including the notes-sample index.
