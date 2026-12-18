# Harbor LangGraph Documentation

## Current Graph Architecture

### Graph: `agent/graph.py` — `build_agent_graph()`

**LangGraph version**: 1.2.24  
**Checkpointer**: `MemorySaver` (in-process, lost on restart)  
**Compiled with**: `g.compile(checkpointer=MemorySaver())`

### Nodes (9)

| Node | File | Purpose |
|------|------|---------|
| `classify` | `agent/graph.py:_classify_node` | Rule-based + LLM: is_task, mode (ask/plan/agent) |
| `understand` | `agent/graph.py:_understand_node` | Extract goal, criteria, load project rules |
| `gather` | `agent/graph.py:_gather_node` | Read cached project overview + repo_map (no LLM) |
| `clarify` | `agent/graph.py:_clarify_node` | `interrupt()` if goal is ambiguous |
| `plan` | `agent/graph.py:_plan_node` | LLM → structured steps with retry |
| `act` | `agent/graph.py:_act_node` | Execute one step per invocation (loops via conditional edge) |
| `verify` | `agent/graph.py:_verify_node` | py_compile + tsc + pytest + LLM goal-check |
| `report` | `agent/graph.py:_report_node` | Generate summary or answer |
| `remember` | `agent/graph.py:_remember_node` | Extract facts → `MemoryStore` (SQLite) |

### Edges

```
START → classify
classify → understand | report          (stopped flag)
understand → gather | report            (stopped flag)
gather → clarify | report               (mode=ask short-circuits)
clarify → plan | report                 (mode=ask or !is_task)
plan → act | report                     (mode=plan stops here)
act → act | verify                      (loops until all steps done)
verify → act | report                   (retry up to 2x on failure)
report → remember → END
```

### State: `agent/state.py` — `AgentState` (TypedDict)

Plain `TypedDict` with no reducers. All fields are overwritten on each node return.

### How Runs Work

1. `POST /api/v1/agent/run` builds the graph, starts `graph.invoke()` in a thread pool executor
2. Nodes emit events via a callback → `asyncio.Queue` → SSE stream to the UI
3. `interrupt()` in `clarify` and `act` (approval gate) pauses the graph
4. `POST /api/v1/agent/{run_id}/resume` calls `graph.invoke(Command(resume=value), config)`
5. `POST /api/v1/agent/{run_id}/stop` calls `graph.update_state(config, {"stopped": True})`

### How Approvals Work

- `needs_approval()` in `tools.py` checks tool name + command patterns
- `interrupt({"tool": ..., "args": ..., "step": ...})` pauses the graph
- Resume endpoint sends `Command(resume={"allow": True/False, "allowAlways": True/False})`
- "Allow always" patterns saved to `<root>/.harbor/allow_commands.json`

### How Stop Works

1. `graph.update_state(config, {"stopped": True})` — sets flag in checkpoint
2. Each node checks `state.get("stopped")` at entry and routes to `report`
3. If waiting for approval, `graph.invoke(Command(resume=False), config)` unblocks the interrupt

---

## Known Bugs (Pre-Part-A)

| Bug | File | Line | Description |
|-----|------|------|-------------|
| Fake ✓ on verify | `graph.py:_verify_node` | ~490 | `verify_passed` defaults to `True` on LLM exception; no real test runner integration |
| Stuck Planning spinner | `routes.py:stream()` | ~130 | No `updates` stream mode; stage transitions only via custom SSE events, not LangGraph native stream |
| Approval buttons don't resume | `routes.py:agent_resume` | ~160 | `_RUNS` entry removed after stream ends; resume 404s if SSE connection dropped |
| Stop doesn't cancel model HTTP | `routes.py:agent_stop` | ~200 | `cancel_event` is set but never checked by `_gen()`; model HTTP request runs to completion |
| MemorySaver lost on restart | `graph.py:build_agent_graph` | ~560 | `MemorySaver()` is in-process; all checkpoints lost on backend restart |
| No recursion limit | `graph.py:build_agent_graph` | ~560 | No `recursion_limit` in config; crashes with unhelpful error on infinite loops |
| No `stage_completed` for all stages | `graph.py` | various | Only `plan` emits `stage_completed`; UI spinner stuck on other stages |

---

## LangGraph Feature Table — Before / After

| Feature | Required By | Status Before | Status After | Evidence |
|---------|-------------|---------------|--------------|---------|
| `StateGraph` with nodes + edges | Part A | ✅ Used | ✅ Used | `graph.py:build_agent_graph` |
| `TypedDict` state | Part A | ✅ Used | ✅ Used | `state.py:AgentState` |
| `Annotated` reducers (`add_messages`, list-append) | Part A | ❌ Not used | ❌ Not used | State uses plain overwrite |
| `input_schema` / `output_schema` | Part A | ❌ Not used | ❌ Not used | `StateGraph(AgentState)` only |
| `context_schema` (runtime context) | Part A | ❌ Not used | ❌ Not used | Settings passed via closure |
| `Command(goto=..., update=...)` in nodes | Part A | ❌ Not used | ❌ Not used | Nodes return plain dicts |
| `recursion_limit` in config | Part A | ❌ Not used | ❌ Not used | No limit set |
| `get_graph(xray=True).draw_mermaid()` | Part A | ❌ Not used | ❌ Not used | No `/api/graph/mermaid` route |
| `interrupt()` | Part D | ✅ Used | ✅ Used | `clarify_node`, `act_node` approval gate |
| `Command(resume=...)` | Part D | ✅ Used | ✅ Used | `routes.py:agent_resume` |
| `MemorySaver` checkpointer | Part C | ✅ Used | ✅ Used | `build_agent_graph` |
| `AsyncSqliteSaver` checkpointer | Part C | ❌ Not used | ❌ Not used | Module not installed |
| `get_state_history()` | Part C | ❌ Not used | ❌ Not used | No history route |
| `update_state()` | Part C | ✅ Partly | ✅ Partly | Used in stop only |
| Time-travel (rewind/fork) | Part C | ❌ Not used | ❌ Not used | No `/runs/{id}/history` route |
| `astream` with `stream_mode` | Part E | ❌ Not used | ❌ Not used | Uses `invoke()` + manual queue |
| `stream_mode=["updates","messages","custom","values"]` | Part E | ❌ Not used | ❌ Not used | Custom SSE only |
| `get_stream_writer()` | Part E | ❌ Not used | ❌ Not used | Uses emit callback |
| `subgraphs=True` in astream | Part E | ❌ Not used | ❌ Not used | No subgraphs |
| Work subgraph | Part B | ❌ Not used | ❌ Not used | `act` is a single node with loop |
| Verify subgraph | Part B | ❌ Not used | ❌ Not used | `verify` is a single node |
| `ToolNode` + `tools_condition` | Part B | ❌ Not used | ❌ Not used | Custom `dispatch()` table |
| `@tool` LangChain functions | Part B | ❌ Not used | ❌ Not used | Plain Python functions |
| `Send` API (map-reduce) | Part B | ❌ Not used | ❌ Not used | Sequential gather/work |
| Team Run subgraphs | Part B | ❌ Not used | ❌ Not used | `supervisor/runner.py` is plain Python |
| `RetryPolicy` on nodes | Part F | ❌ Not used | ❌ Not used | Manual retry in `_call_agent` |
| `CachePolicy` on nodes | Part F | ❌ Not used | ❌ Not used | No caching |
| Per-node timeouts | Part F | ✅ Partly | ✅ Partly | `num_predict` cap + `_VERIFY_TOTAL_TIMEOUT` |
| Cancel within 2s | Part F | ❌ Not used | ❌ Not used | `cancel_event` not checked by `_gen` |
| Metrics in state | Part F | ✅ Partly | ✅ Partly | `prompt_tokens`, `completion_tokens` |
| `BaseStore` / `InMemoryStore` | Part G | ❌ Not used | ❌ Not used | Custom `MemoryStore` on SQLite |
| Store namespaces | Part G | ❌ Not used | ❌ Not used | Single `project_memory` table |
| Semantic search in store | Part G | ❌ Not used | ❌ Not used | No embeddings in agent |
| `@entrypoint` / `@task` functional API | Part G | ❌ Not used | ❌ Not used | No standalone workflows |
| `langgraph.json` for Studio | Part H | ❌ Not used | ❌ Not used | No file exists |
| Unit tests with fake model | Part H | ✅ Used | ✅ Used | `test_agent.py` (49 tests) |
| Integration tests with real Ollama | Part H | ❌ Not used | ❌ Not used | All tests use `provider=fake` |

---

## Part-by-Part Completion Status

### Part 0: Audit and Upgrade ✅ COMPLETE
- LangGraph 1.2.24 pinned in `pyproject.toml`
- `langchain-core` 1.8.5 installed (pulled by langgraph)
- `langchain-ollama` and `langgraph-checkpoint-sqlite` **not installed** (not needed by current code)
- This document written to `docs/LANGGRAPH.md`
- All bugs identified with file+line above

### Part A: State, Graph Structure, Runtime Context ❌ NOT IMPLEMENTED
**Missing**:
- `Annotated` reducers on state fields (messages, steps, tool_results, errors, file_changes, stage_status)
- `input_schema` / `output_schema` on `StateGraph`
- `context_schema` for per-run settings (project_root, model, provider config, OS shell)
- Nodes reading context via `runtime.context`
- `Command(goto=..., update=...)` for dynamic routing
- `recursion_limit` in run config
- `GET /api/graph/mermaid` endpoint

**What exists**: Plain `TypedDict` state, conditional edges via routing functions, `interrupt()` for clarify/approval.

### Part B: Subgraphs, Tools, Parallelism ❌ NOT IMPLEMENTED
**Missing**:
- `work` as a compiled subgraph
- `verify` as a parallel subgraph (fan-out typecheck/lint/tests/goal)
- `ToolNode` + `tools_condition`
- `@tool` decorated LangChain functions
- `Send` API for parallel gather/work
- Team Run as compiled subgraphs with supervisor `Command(goto=bot)`

**What exists**: `act` node loops sequentially, `verify` node runs checks sequentially, `supervisor/runner.py` is plain Python with no LangGraph.

### Part C: Persistence, Checkpoints, Time Travel ❌ NOT IMPLEMENTED
**Missing**:
- `AsyncSqliteSaver` in `%APPDATA%\Harbor\checkpoints.db`
- Resume after crash/restart UI
- `GET /api/runs/{id}/history`
- `POST /api/runs/{id}/rewind`
- `POST /api/runs/{id}/fork`
- Run timeline UI with checkpoint dots

**What exists**: `MemorySaver` (in-process, lost on restart), `update_state()` used only for stop.

### Part D: Human-in-the-Loop ✅ PARTLY IMPLEMENTED
**Implemented**:
- `interrupt()` in `clarify_node` and `act_node` (approval gate)
- `Command(resume=value)` in resume endpoint
- "Allow always" per-project patterns in `.harbor/allow_commands.json`
- Deny skips step with reason recorded

**Missing**:
- `interrupt()` payload with `type`, `command`, `cwd`, `risk` fields (current: `tool`, `args`, `step`)
- `POST /api/runs/{run_id}/resume` with `{"decision": "allow"|"allow_always"|"deny", "edit": ...}` schema
- Plan approval interrupt (plan mode: interrupt after plan, user edits steps)
- Approval card fix: buttons clickable, loading state, resume within 1s

### Part E: Streaming ❌ NOT IMPLEMENTED
**Missing**:
- `astream` with `stream_mode=["updates","messages","custom","values"]`
- `subgraphs=True`
- `get_stream_writer()` for progress events
- `__interrupt__` events in SSE stream
- `Last-Event-ID` resume

**What exists**: `graph.invoke()` in thread pool + manual `asyncio.Queue` + custom SSE events. Heartbeats present. No native LangGraph streaming.

### Part F: Reliability and Speed ❌ NOT IMPLEMENTED
**Missing**:
- `RetryPolicy` on model/network nodes
- `CachePolicy` on deterministic nodes
- Cancel that aborts model HTTP request (current: sets flag but model runs to completion)
- Metrics per node in Performance panel

**What exists**: Manual retry in `_call_agent`, `num_predict` cap as timeout proxy, `prompt_tokens`/`completion_tokens` in state.

### Part G: Long-term Memory and Functional API ❌ NOT IMPLEMENTED
**Missing**:
- `BaseStore` / `InMemoryStore` with namespaces
- Store namespaces: `("project", id, "facts")`, `("user", "prefs")`, `("bot", id)`
- Semantic search with `nomic-embed-text`
- `@entrypoint` / `@task` for standalone workflows (Explain file, Generate tests, Commit message)

**What exists**: Custom `MemoryStore` class on SQLite `project_memory` table, used by `remember_node`. No LangGraph Store API.

### Part H: Tests, Dev Tools, Build ✅ PARTLY IMPLEMENTED
**Implemented**:
- Unit tests with fake model: 49 tests in `test_agent.py` covering routing, tools, memory, error handling
- All 394 backend tests pass (7 skipped)

**Missing**:
- Tests for: `Send` fan-out, deferred join, `RetryPolicy`/`CachePolicy`, `recursion_limit`, store read/write
- Integration tests with real Ollama
- `langgraph.json` for LangGraph Studio

---

## Test Results (Baseline)

```
394 passed, 7 skipped
```

## Rebuild Commands (Windows)

```cmd
rem Run all backend tests
cd apps\backend
.venv\Scripts\python -m pytest -q

rem Run lint
.venv\Scripts\python -m ruff check src tests

rem Run typecheck
.venv\Scripts\python -m pyright src

rem Build installer
pnpm package:win
```

## Graph Diagram (Current)

```mermaid
graph TD
    START --> classify
    classify -->|stopped| report
    classify --> understand
    understand -->|stopped| report
    understand --> gather
    gather -->|mode=ask| report
    gather --> clarify
    clarify -->|mode=ask or !is_task| report
    clarify --> plan
    plan -->|mode=plan| report
    plan --> act
    act -->|all steps done| verify
    act -->|more steps| act
    verify -->|passed or max retries| report
    verify -->|failed, retries<2| act
    report --> remember
    remember --> END
```
