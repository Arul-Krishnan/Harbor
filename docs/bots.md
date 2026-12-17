# Bots

Bots are custom AI agents with a fixed personality, model, tools, and approval policy. They are the building blocks of Harbor's multi-agent system.

## Creating a bot

Open the **Bots** sidebar (Ctrl+Shift+B) and click **+ New bot**. Fill in:

- **Name and icon** — displayed in the chat picker and @mentions
- **Description** — shown in the bot list
- **Role** — the agent's role (e.g. `senior-developer`, `code-review`)
- **System prompt** — the instructions sent before every message. Supports variables:
  - `{{project}}` — the open folder name
  - `{{selection}}` — the selected text in the editor
  - `{{rules}}` — the project's `.harbor/rules/*.md` content
- **Model chain** — primary model and fallbacks (local → free → paid)
- **Temperature** — 0.0 (deterministic) to 2.0 (creative)
- **Context size** — 0 = auto-detect from model
- **Allowed tools** — which tools the bot may call
- **MCP servers** — which MCP servers the bot may use
- **Memory** — whether the bot remembers facts across sessions
- **Autonomy** — `ask` (read-only), `agent` (can write files), or `plan-only`
- **Approval policy** — max steps, cost, time, and whether writes need approval

## Built-in starter bots

| Bot | Role | Autonomy |
|---|---|---|
| Coder | senior-developer | agent |
| Reviewer | code-review | ask |
| Test Writer | unit-testing | agent |
| Debugger | bug-fixing | agent |
| Refactorer | senior-developer | agent |
| Docs Writer | senior-developer | agent |
| Security Auditor | security | ask |
| Architect / Planner | software-architect | plan-only |
| Git Commit Helper | senior-developer | ask |
| Explainer | assistant | ask |

All starter bots are editable. Duplicate one to create a custom variant.

## Using a bot

- **Chat picker** — select a bot from the dropdown in the Composer
- **@mention** — type `@botname` in the chat prompt
- **Right-click** — right-click a selection in the editor and choose "Ask [Bot] about this selection" (via the command palette)

## Project bots

Set `scope: project` and provide a `root` path to save the bot as `.harbor/bots/<id>.yaml`. Project bots are committed with the repository and shared with the team.

## Import / export

- **Export** — click the export button on a bot to download JSON or YAML
- **Import** — drag a JSON/YAML file onto the Bots view or use the import button

## Test panel

Click **Test** on any bot to run it against a sample prompt. The panel shows:
- The model's response
- Token counts (prompt + completion)
- Estimated cost (GPT-4o pricing as reference)
- Tool calls the bot would make

## API

```
GET    /api/v1/bots                  List all bots (global + project)
GET    /api/v1/bots/:id              Get a bot
PUT    /api/v1/bots/:id              Create or update a bot
DELETE /api/v1/bots/:id              Delete a bot
POST   /api/v1/bots/:id/duplicate    Duplicate a bot
GET    /api/v1/bots/:id/export       Export as JSON or YAML
POST   /api/v1/bots/import           Import from JSON
POST   /api/v1/bots/:id/test         Run the test panel
```
