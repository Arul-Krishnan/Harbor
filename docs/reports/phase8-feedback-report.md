# Phase 8 feedback report

Review date: 2026-11-25. Scope: code review, security, business logic, and performance on the notes sample. The window used `HARBOR_PROVIDER=fake` and `HARBOR_EMBEDDER=fake`. No cloud model was called.

## Hands-on

Review this folder listed `security hypothesis` and `code-review unreviewed`. Screenshot: `phase8-01-review.png`.

The four agents read the bounded index. A security note with empty evidence is stored as `needs-evidence` with `createdBy.kind` `agent` and no scanner ids, even when the model text claims a scanner wrote it.

## Inference

The review window did not call Ollama. Each agent is assigned its catalog model: security, code review, and business logic use `qwen3-4b` on the low profile, and performance uses `qwen2.5-coder-7b-instruct`. Those weights were not loaded for this review.

## Scanners

OpenGrep 2.0.0 with `harbor.yml` on the review package and the Phase 8 e2e: no findings. ESLint, Ruff, and Pyright were clean in `pnpm check`.

## Findings

### P8-1 — Medium — fixed

- File: `apps/backend/src/harbor_backend/reviews/service.py`
- Line: 59
- Evidence: the first review call passed the catalog embedding id, `qwen3-embedding-8b`, into `generate` for every review role.
- Recommendation: use the catalog recommendation for that role.
- Status: fixed. `test_security_without_evidence_is_a_hypothesis` asserts security is `qwen3-4b`, performance is `qwen2.5-coder-7b-instruct`, and no finding uses the embedding id.

## Counts

| | |
| --- | --- |
| Findings | 1 |
| Fixed | 1 |
| Accepted | 0 |
| Open high | 0 |

## Tests

`pnpm check` passed: Vitest 11 renderer + 25 main, pytest 46, and 7 Playwright tests including the notes-sample review.
