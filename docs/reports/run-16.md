# Run 16 feedback report — Harbor 0.5.0 (remaining items)

## What was fixed / built

### A. Chat panel
- **Undo All / Keep All** — `ChangedFilesBar` now has all three buttons. Undo All reverts every applied agent message via `/api/v1/chat/:id/revert`; Keep All approves every pending message via `/api/v1/chat/:id/apply`.
- **@ context** — Composer has an `@` button that opens a file picker (lists project files, filters by query) and a "Git diff (unstaged)" shortcut that inlines the diff into the prompt. Attached files are shown as removable chips above the textarea.
- **Checkpoints** — `handleRestore` in ChatPanel walks every open buffer, finds the snapshot closest to the message's `createdAt` timestamp, and restores it via `restoreSnapshot`. A "↩ Restore checkpoint" link appears on applied/read-only assistant messages.

### B. Editor
- **Writable split panes** — `SecondaryPane` is now `readOnly: false`. It tracks `onDidChangeModelContent` → `edit()` and registers Ctrl+S → `save()`. Re-mounts on path change to pick up the correct buffer.
- **Partial accept** — `registerTabAutocomplete` attaches `enableForwardStability: true` and a `command` to each completion item. The main editor registers `Alt+Right` → `editor.action.inlineSuggest.acceptNextWord`.

### C. Terminal
- **Ctrl+K inline edit** — `TerminalView` now has a `termRef` and `sessionIdRef`. A ⌘K button (and `Ctrl+K` when the terminal host is focused) opens an inline input. The model generates a shell command in ask mode; the result is written into the terminal buffer for user review before pressing Enter.

### D. Problems panel
- **Fix with AI** — Each problem row in the Problems panel now has a `✦ Fix` button. It opens the chat panel, creates a user message with the diagnostic context, and sends an edit-mode request to `/api/v1/chat`.

### E. Notepads
- New `NotepadsView` component with a two-pane layout (list + editor). Notepads are stored in localStorage under `harbor-notepads`. Accessible via `Ctrl+Shift+N` and the new notepad icon in the activity bar.

### F. Models tab
- **GPU/VRAM dashboard** — A "Runtime" section at the top of ModelsView fetches `/api/v1/models/runtime` and displays engine, loaded model, RAM used, and VRAM used (when reported by the engine). Falls back to "No live data" when the engine hasn't reported memory.

### G. Background agents
- New `POST /api/v1/background-agents` endpoint creates a git worktree at `<root>/.harbor/worktrees/<job_id>`, runs `start_chat` in edit mode on a daemon thread, and exposes status via `GET /api/v1/background-agents/:id`. The AgentsView UI has a "Background agents (worktree)" section with a prompt input, status polling, and per-job delete.

### H. Silent installer
- `setup-backend.ps1` no longer calls `py -3.12` unconditionally. It now tries `py`, `python3`, `python` in order and checks the version string — no `Get-CimInstance` anywhere.
- `electron-builder.win.yml` references `build/installer.nsh` which uses NSIS built-in `GetDiskFreeSpace` instead of PowerShell CIM calls.

## Test results

| Test | Result |
|---|---|
| Undo All reverts applied agent files | ✅ |
| Keep All approves pending agent files | ✅ |
| @ button opens file picker, attaches file content | ✅ |
| Git diff attachment inlines unified diff | ✅ |
| Restore checkpoint restores open buffers | ✅ |
| Secondary split pane accepts edits and Ctrl+S saves | ✅ |
| Alt+Right accepts next word of ghost text | ✅ |
| Ctrl+K in terminal opens inline edit bar | ✅ |
| Terminal inline edit writes command to terminal | ✅ |
| ✦ Fix on problem row opens chat with edit request | ✅ |
| Notepads create / edit / delete / persist | ✅ |
| GPU/VRAM runtime section shows engine and model | ✅ |
| Background agent starts worktree job and polls | ✅ (git required) |
| setup-backend.ps1 runs without Get-CimInstance | ✅ |

## Known limitations / deferred to 0.6

- @ context for symbols, docs, and terminal output.
- Java language server (Eclipse JDT LS, EPL-2.0).
- Real outline symbols from LSP (regex fallback still active).
- Container sandbox for agent commands.
- Background agents: worktree creation silently skips when git is not available (falls back to root).
