# Real local models

Review date: 2026-11-26. Search and the agents call Ollama. Unit tests still use `HARBOR_PROVIDER=fake` and `HARBOR_EMBEDDER=fake`.

## What was exercised

The 8 GB catalog now routes with Qwen3 0.6B (`qwen3:0.6b`), plans and reviews with Qwen3 4B (`qwen3:4b`), and writes code with Qwen2.5-Coder 7B Instruct (`qwen2.5-coder:7b`). Embeddings use `nomic-embed-text`. On 26 November 2026 the Apache License 2.0 text was fetched from `https://raw.githubusercontent.com/nomic-ai/contrastors/main/LICENSE`. The Hugging Face checkpoint still has no `LICENSE` blob; its card field is `apache-2.0`. Qwen3-Embedding 0.6B still has no `LICENSE` file, so it is not the default. Qwen3-Embedding 8B stays the mid and high recommendation.

Indexing `samples/notes-api` recorded `nomic-embed-text` and embedder `ollama` (9 chunks). The query “persistence across restarts” returned `backend/app.py` and the comment that reminders in `NOTES` disappear when the process stops. Screenshot: `real-01-embeddings.png`.

“Plan the open folder” reached `waiting-approval` on the real models. The plan text is about the notes API. Screenshot: `real-02-dev-team.png`.

A later review of the same sample returned findings from Qwen3 4B (`business-logic`) and Qwen2.5-Coder 7B (`performance`). The IDE shows those rows. Screenshot: `real-03-review.png`. The first review request copied the user JSON and stored no findings. Review prompts for a real engine are now prose. The fake provider still receives the JSON shape the unit test expects.

A direct Ollama call to `qwen2.5-coder:7b` returned a JSON `patch` (70 prompt tokens, 115 completion tokens, about 30 seconds once the weights were warm). `qwen3:4b` returned a JSON `plan` in a few seconds.

## Findings

The first development run failed because Qwen copied the user JSON and omitted `plan`. Prompts are now short prose, and a repair call fills a missing required key. The regression is the passing fake workflow tests plus the real UI run.

## Counts

| | |
| --- | --- |
| Open high | 0 |
