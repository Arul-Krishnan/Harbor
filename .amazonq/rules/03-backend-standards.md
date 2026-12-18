# Backend Standards

## FastAPI

- All routes use `async def`. Blocking I/O (file reads, subprocess) must run in `asyncio.to_thread` or a `ProcessPoolExecutor`.
- Route modules live under `apps/backend/src/harbor_backend/<feature>/routes.py`. Register them in `apps/backend/src/harbor_backend/app.py`.
- Use Pydantic v2 models for all request/response bodies. Never use bare `dict` in route signatures.
- Return `JSONResponse` only for error overrides. Normal responses use typed Pydantic return types.
- Every new route needs at least one pytest integration test in `apps/backend/tests/`.

## LangGraph Agent

The agent graph is `apps/backend/src/harbor_backend/agent/graph.py`. It has 9 nodes: `classify → understand → gather → clarify → plan → act → verify → report → remember`.

### AgentState

`AgentState` is defined in `agent/state.py`. It is a `TypedDict`. All fields are `total=False`. Never add required fields — use `.get()` with defaults everywhere.

Key fields to know:
- `stage`: current node name
- `plan`: `list[PlanStep]` — each step has `id, text, status, type, path, purpose, command, cwd, depends_on`
- `changed_files`: `list[dict]` with `path, op, added, removed, status`
- `stopped`: set to `True` by the Stop button; every node checks this first
- `mode`: `ask | agent | plan`

### Checkpointing

- Use `MemorySaver` for in-process runs (current). `AsyncSqliteSaver` is the target for persistent cross-session checkpoints.
- Checkpoint key is `{"configurable": {"thread_id": run_id}}`.
- When adding `AsyncSqliteSaver`, use the shared `Database` object from `db.py` — never open a second SQLite connection.

### Human-in-the-Loop

- Use `langgraph.types.interrupt(payload)` to pause a run for user approval. Resume with `Command(resume=value)`.
- The approval gate is in `_act_node` in `graph.py`. The `needs_approval` function is in `agent/tools.py`.
- Approval payloads: `{"tool": str, "args": dict, "step": str}`. Resume values: `True | False | {"allow": bool, "allowAlways": bool}`.
- Never auto-approve destructive tools (`delete_file`, `run_command` with side effects).

### Deterministic File-Write Fallback (7B Models)

When a 7B model returns empty or malformed content for a `create_file` step:
1. Log a warning with `logging.getLogger("harbor.agent").warning(...)` — include file path and step id.
2. Mark the step `not_executed` (not `failed`) if the model returned `{"tool": "done"}` with no content.
3. Retry once with a corrected system prompt that includes the syntax error or emptiness reason.
4. If the retry also fails, mark `failed` and continue to the next independent step.

### Merge-Safe Edits

- `edit_file` uses targeted hunks: `{"old_text": "...", "new_text": "..."}` or `{"append_to_end": true, "new_text": "..."}`.
- Never pass `{"content": "..."}` to `edit_file` on an existing file — that overwrites the whole file.
- `_dedup_plan_steps` in `graph.py` deduplicates steps by path and converts `create_file → edit_file` when the file already exists. Always call it after parsing plan steps.
- Never append duplicate lines. Before appending, check that the target string is not already present.

### Per-Project Isolation

- Chat history is keyed by `(project_id, session_id)`. See `chat/history.py`.
- Memory facts are keyed by `project_id`. See `agent/memory.py`.
- Never mix history or memory across projects.

### SQLite

- All DB access goes through `db.py:Database`. Never import `aiosqlite` directly in feature modules.
- Schema migrations are numbered integers in `db.py`. Add a new migration for every schema change — never ALTER TABLE manually.
- WAL mode is set at startup. Never change the journal mode.

## Testing Standards

- Every backend change needs pytest coverage. Minimum: one unit test per new function, one integration test per new route.
- Use `HARBOR_PROVIDER=fake` for all tests. Never call a real Ollama or cloud endpoint in tests.
- Test files live in `apps/backend/tests/`. Mirror the source structure: `tests/agent/test_graph.py` for `agent/graph.py`.
- Run tests with: `apps\backend\.venv\Scripts\python.exe -m pytest apps\backend\tests\ -x -q`
- A test that imports a missing dependency must use `pytest.importorskip("module")`, not a bare `import`.
- Never mock `open` or `Path.write_text` globally — use `tmp_path` fixtures.

## Ruff / Lint

- Ruff config is in `apps/backend/pyproject.toml`. Run: `apps\backend\.venv\Scripts\python.exe -m ruff check apps\backend\src\`
- Fix all `E`, `F`, `I` violations before reporting done. `W` warnings must be reviewed.
- Never disable a ruff rule inline (`# noqa`) without a comment explaining why.
