# Workflows

A workflow is a saved multi-agent pipeline that you can run with one click or from the command palette.

## Creating a workflow

1. Open **Agents** → **Team Run**.
2. Select a preset or configure steps manually.
3. Run it once to verify it works.
4. Click **Save workflow…** and give it a name.

## Running a workflow

- Click the workflow in the **Team Run** list and press **▶ Run Team**.
- Or open the command palette (Ctrl+Shift+P) and type the workflow name.

## Workflow steps

Each step has:
- `id` — unique identifier
- `kind` — `sequential`, `parallel`, `reviewer-loop`, or `debate`
- `botIds` — which bots to use (from the Bots sidebar)
- `maxRounds` — for reviewer-loop, how many rounds before giving up
- `description` — human-readable label

## Preset workflows

| Name | Steps |
|---|---|
| Feature: Plan → Code → Test → Review | architect → coder → test-writer → reviewer-loop(coder, reviewer) |
| Security Audit + Fix | security-auditor → coder |
| Architecture Debate | debate(architect, architect) |

## Storage

Workflows are stored in the Harbor SQLite database (`~/.harbor/harbor.db`). They are not project-scoped by default, but you can export them as JSON and commit them to your project.

## API

```
GET  /api/v1/supervisor/workflows        List all saved workflows
PUT  /api/v1/supervisor/workflows/:id    Save or update a workflow
DELETE /api/v1/supervisor/workflows/:id  Delete a workflow
```
