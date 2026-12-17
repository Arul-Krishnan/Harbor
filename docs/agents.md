# Agents and Multi-Agent Orchestration

Harbor's supervisor system lets you run a team of AI agents on a task. Each subagent runs with its own isolated context, model, tools, and budget, and returns a structured result. The supervisor merges the results and produces a single summary.

## Team Run

Open the **Agents** sidebar (Ctrl+Shift+A) and select the **Team Run** tab. Choose a workflow, type a prompt, and click **▶ Run Team**.

### Patterns

| Pattern | Description |
|---|---|
| `sequential` | Agents run one after another. Each agent sees the previous agent's output. |
| `parallel` | Agents run independently on the same context. Local models run one at a time (8 GB VRAM constraint). Cloud models can fan out. |
| `reviewer-loop` | A coder agent and a reviewer agent alternate until the reviewer approves or `maxRounds` is reached. |
| `debate` | Two agents give independent opinions. The supervisor picks the better one. |

### Resource-aware scheduling

On an 8 GB VRAM machine, only one local model runs at a time. Harbor queues parallel subagents and runs them sequentially. Cloud subagents are not subject to this constraint.

### Preset workflows

- **Feature: Plan → Code → Test → Review** — Full feature pipeline using Architect, Coder, Test Writer, and a reviewer loop.
- **Security Audit + Fix** — Security Auditor finds issues, Coder fixes them.
- **Architecture Debate** — Two Architect bots debate the best approach.

### Saving workflows

After running a team, click **Save workflow…** to persist it. Saved workflows appear in the workflow list and can be run from the command palette (`view.mcp`).

## Background agents

The **Background** tab runs a single agent in a separate git worktree. Git must be available. The agent runs asynchronously and you can poll its status.

## Subagent results

Each subagent returns:
- `summary` — what it did
- `filesChanged` — paths it modified
- `evidence` — supporting detail
- `status` — `done` or `failed`
- Token counts and runtime

The supervisor sees only these structured results, not raw transcripts, to save context.

## API

```
POST /api/v1/supervisor/run          Start a team run (SSE streaming)
POST /api/v1/supervisor/run/:id/stop Stop a running team
GET  /api/v1/supervisor/runs         List past team runs
GET  /api/v1/supervisor/runs/:id     Get a specific run
GET  /api/v1/supervisor/workflows    List saved workflows
PUT  /api/v1/supervisor/workflows/:id Save a workflow
DELETE /api/v1/supervisor/workflows/:id Delete a workflow
```

## SSE events

| Event | Payload |
|---|---|
| `team_start` | `{ runId, workflowId }` |
| `team_step` | `{ stepId, kind, status, round? }` |
| `subagent_start` | `{ agentId }` |
| `subagent_done` | `{ agentId, status, runtimeMs, error? }` |
| `team_done` | `{ results, summary, promptTokens, completionTokens, runtimeMs }` |
| `team_error` | `{ message }` |
| `team_end` | `{ runId }` |
