# Harbor Core Rules

## Project Identity

Harbor is a local-first desktop IDE: `apps/desktop` (Electron + React + Vite + TypeScript + Monaco) communicates with `apps/backend` (FastAPI + LangGraph + SQLite) exclusively over `http://127.0.0.1:8765` using a bearer token. The renderer is sandboxed — no Node, no direct IPC, no arbitrary URLs. All filesystem and shell access goes through Electron main.

Key paths:
- Agent graph: `apps/backend/src/harbor_backend/agent/graph.py`
- Agent state: `apps/backend/src/harbor_backend/agent/state.py` (`AgentState`, `PlanStep`, `ToolCall`)
- Config: `apps/backend/src/harbor_backend/config.py` (`Settings`, `assert_bind_host`)
- Checkpoints: `apps/backend/src/harbor_backend/chat/checkpoints.py` (`CheckpointStore`)
- Chat panel: `apps/desktop/src/renderer/features/chat/ChatPanel.tsx`
- Editor: `apps/desktop/src/renderer/features/editor/EditorView.tsx`
- Shared types: `packages/contracts/src/`

## Reuse-First Rule

Before writing any new code:
1. Search the existing codebase for the function, type, or pattern.
2. Extend or compose existing code. Never duplicate logic.
3. Never remove existing features, tests, or exports — only add or fix.
4. Never replace a working implementation with a stub, placeholder, or `TODO`.
5. If a file already exists, read it fully before editing. Use `edit_file` with targeted hunks, never overwrite the whole file unless explicitly asked.

## Honest Status Rule

- Never report ✓ or "Done" unless every changed file compiles, every new test passes, and every lint/typecheck check passes.
- Every fix report must include: file path (relative to repo root), line number(s), what changed, and the exact test/lint output that confirms it.
- If a step fails, report the exact error with file + line. Do not silently skip failures.
- `PlanStep.status` values: `pending | running | done | failed | unverified | skipped | denied | not_executed`. Never invent new values.

## Windows 11 Shell Rules

The development machine is Windows 11. All shell commands must be valid for `cmd.exe` or PowerShell. The backend `agent_shell` config defaults to `"cmd"`.

**Never use:**
- `source` (Linux only) — use `apps\backend\.venv\Scripts\activate.bat` in cmd or `apps\backend\.venv\Scripts\Activate.ps1` in PowerShell
- `python3` — use `python` or `apps\backend\.venv\Scripts\python.exe`
- Unix path separators in shell commands — use `\` in cmd, `/` works in PowerShell
- `kill` or `pkill` — use `taskkill /F /T /PID <pid>` to kill a process tree
- `&&` chaining in cmd for background processes — use separate commands or PowerShell jobs

**Always use:**
- `apps\backend\.venv\Scripts\python.exe` for the virtualenv Python
- `pnpm` (not `npm`) for Node package management
- `node scripts\dev.mjs` to start the dev server (starts both API and Electron)
- `taskkill /F /T /PID <pid>` to terminate a process and its children
- `py -3.12` when creating a new virtualenv: `py -3.12 -m venv apps\backend\.venv`

**Process-tree kill pattern (cmd):**
```cmd
for /f "tokens=2" %i in ('tasklist /fi "imagename eq node.exe" /fo list ^| findstr PID') do taskkill /F /T /PID %i
```

**Activate virtualenv (cmd):**
```cmd
apps\backend\.venv\Scripts\activate.bat
```

**Activate virtualenv (PowerShell):**
```powershell
apps\backend\.venv\Scripts\Activate.ps1
```

## No Placeholders Rule

Every file written must be complete and runnable. No `# TODO`, `// TODO`, `pass  # implement`, `throw new Error('not implemented')`, or similar stubs in production code paths. Test files may use `pytest.skip` with a reason only when the dependency is genuinely unavailable.
