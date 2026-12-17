# Changelog

All notable changes to Harbor are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.5.0] — unreleased

### Added
- **Right-side chat panel** — Cursor-style panel toggled with ✦ / `Ctrl+Shift+L`. Session tabs with history search, thread timeline (thinking indicator, explored-files row, collapsible diff, agent approval block), changed-files bar with **Undo All / Keep All / Review**, and Composer with Ask / Edit / Agent / Plan modes, per-mode model picker, and **@ context** (files + git diff). Sessions persisted in `localStorage`.
- **Models tab** — sidebar activity (`Ctrl+Shift+M`) styled like VS Code Extensions. Catalog cards show display name, license, RAM needed, categories, and a "Recommended for your PC" badge. One-click Ollama download with progress polling and delete. Per-role model assignment (Coder, Planner/Reviewer, Router, Embeddings, Autocomplete) persisted in `localStorage`. Cloud section (off by default). **GPU/VRAM runtime dashboard** via `/api/v1/models/runtime`.
- **Tab autocomplete** — Monaco inline completions provider calls `POST /api/v1/autocomplete` (FIM prompt, `qwen2.5-coder:1.5b` by default). Ghost text; Tab accepts; **Alt+Right partial accept** (word-by-word).
- **Ctrl+K inline edit** — `InlineEditWidget` overlays the editor on `Ctrl+K`. Describe a change; the model applies it and shows the diff.
- **Ctrl+K inline edit in terminal** — ⌘K button in the terminal toolbar opens an inline input; the model generates a shell command written into the terminal buffer for review.
- **Plan mode** — new `plan` chat mode returns `steps[]`; rendered as an ordered list in the thread.
- **Project rules** — `load_project_rules` reads `.harbor/rules/*.md` and `AGENTS.md` and injects them into every chat system prompt.
- **AI commit messages** — ✦ AI message button in Source Control calls `POST /api/v1/git/commit-message` with the staged diff and fills the commit textarea.
- **Chat history API** — `GET /api/v1/chat/sessions` (list/search) and `DELETE /api/v1/chat/sessions/:id`.
- **Checkpoints** — "↩ Restore checkpoint" on applied assistant messages restores open file buffers to their snapshots at that point in time.
- **Fix with AI** — ✦ Fix button on every problem row in the Problems panel sends an edit-mode chat request.
- **Notepads** — `NotepadsView` in the sidebar (`Ctrl+Shift+N`). Create, edit, and delete reusable context snippets stored in `localStorage`.
- **Background agents** — `POST /api/v1/background-agents` runs a chat edit in a separate git worktree on a daemon thread. AgentsView exposes a prompt input, status polling, and delete.
- **Writable split editor panes** — secondary pane is now editable with change tracking and Ctrl+S save.
- **Silent installer fix** — `setup-backend.ps1` uses safe Python discovery (no `Get-CimInstance`); NSIS installer uses `build/installer.nsh` with built-in disk checks.
- **`docs/cursor-parity.md`** — updated table; all 0.5.0 items marked ✅.

### Changed
- Backend version: `0.1.0` → `0.5.0`.
- Desktop version: `0.4.0` → `0.5.0`.
- `Activity` type extended with `"models"` and `"notepads"`.
- `start_chat` accepts optional `rules` string and supports `plan` mode.
- Workbench title bar holds the ✦ chat toggle.
- `ChangedFilesBar` accepts `sessionId` and implements Undo All / Keep All.
- `SecondaryPane` is writable.

### Fixed
- `Activity` persistence guard now accepts `"models"` and `"notepads"`.
- Silent installer no longer crashes on `Get-CimInstance` on minimal Windows installs.

## [0.4.0] — previous release

Initial public release with editor, Git, local model providers, terminal, debugger, search, and scanner integration.
