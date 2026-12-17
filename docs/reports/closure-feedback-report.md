# Closure feedback

Review date: 2026-11-25. The window used the fake provider. A separate Ollama call to `qwen3:0.6b` returned a live sentence.

## What was exercised

Ask mode on the notes sample stayed read-only and named the catalog lightweight model `qwen3-4b`. Token usage and the architecture line showed local totals and `python`. The delivery loop reached `waiting-for-user` after a lead return and a bug-fix stage. Screenshots: `chat-01-ask.png`, `studio-01-usage.png`, `loop-01-approval.png`.

Edit applies a diff and revert restores the original file. Agent writes `AGENT.md` only after approval. Review does not write. Those paths are in `tests/test_chat_loop.py`.

Sample agents no longer send a model id. Empty assignments resolve from the catalog. A project assignment overrides the complexity guess. An unknown override is rejected.

Findings now include method, root cause, and suggested code. `samples/spring-notes` is a Maven snippet. SpotBugs and Dependency-Check are not installed here, so those runs are skipped. ESLint is not on the scanner path for that sample.

`docker/Dockerfile` and `docker/docker-compose.yml` publish the API on `127.0.0.1:8765`. `docs/deployment.md` explains the bind.

## Findings

No new defect remained after the architecture request was changed from a query string to a POST. The desktop path policy rejects `?` in API paths, so the first dogfood left the architecture line empty. The regression is the passing chat e2e.

## Counts

| | |
| --- | --- |
| Open high | 0 |
