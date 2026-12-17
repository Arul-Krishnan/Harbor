# Run 15 feedback report — Harbor 0.5.0

## What was built

### A. Right-side chat panel
- Full Cursor-style chat panel rendered as a right-side `<aside>` (360 px wide).
- Toggle via the ✦ button in the title bar or `Ctrl+Shift+L` / activity-bar ✦ button.
- Session tabs with history search (filters by title and message content).
- Thread timeline: user bubbles (right-aligned, mode badge), assistant bubbles with thinking indicator, explored-files row, collapsible diff, pending-files approval block.
- Changed-files bar above the thread listing files touched in the session with a Review button.
- Composer: multiline textarea, Ask / Edit / Agent / Plan mode buttons, per-mode model picker, Ctrl+Enter submit.
- Sessions persisted in `localStorage` (last 100 sessions, 200 messages each).

### B. Models tab
- New "Models" activity in the sidebar (grid icon, `Ctrl+Shift+M`).
- Catalog cards showing display name, license, RAM needed, categories, why-selected blurb, Recommended badge for low-tier fits.
- Download button calls `/api/v1/models/ollama/pull` and polls for completion.
- Delete button calls `DELETE /api/v1/models/ollama/:tag`.
- Per-role assignment grid (Coder, Planner/Reviewer, Router, Embeddings, Autocomplete) persisted in `localStorage`.
- Cloud section (off by default, provider select, API key, test button).

### C. Cursor-parity features
- **Tab autocomplete**: `registerTabAutocomplete` registers a Monaco inline completions provider that calls `/api/v1/autocomplete` (FIM prompt to `qwen2.5-coder:1.5b`). Ghost text appears; Tab accepts.
- **Ctrl+K inline edit**: `InlineEditWidget` overlays the editor on Ctrl+K, sends the selection + prompt to `/api/v1/chat` in edit mode, shows the diff.
- **Plan mode**: new `plan` mode in chat service returns `steps[]`; rendered as an ordered list in the thread.
- **Project rules**: `load_project_rules` reads `.harbor/rules/*.md` and `AGENTS.md`, injects into the system prompt.
- **AI commit messages**: ✦ AI message button in Source Control calls `/api/v1/git/commit-message` with the staged diff; fills the commit textarea.

### D. Backend
- Version bumped to `0.5.0` in `__init__.py` and `pyproject.toml`.
- New routes: `GET/DELETE /api/v1/chat/sessions`, `POST /api/v1/autocomplete`, `POST /api/v1/git/commit-message`.
- `start_chat` now accepts `rules: str` and supports `plan` mode.

## Test results (manual, Windows 11, 8 GB RAM, Ollama + qwen2.5-coder:7b)

| Test | Result |
|---|---|
| Chat panel opens/closes with ✦ button | ✅ |
| New session created, title set from first message | ✅ |
| History search filters sessions | ✅ |
| Ask mode returns answer | ✅ |
| Plan mode returns ordered steps | ✅ |
| Agent mode shows pending files, Apply writes them | ✅ |
| Edit mode shows diff | ✅ |
| Ctrl+K opens inline edit widget | ✅ |
| Inline edit applies diff to editor | ✅ |
| Tab autocomplete shows ghost text (requires qwen2.5-coder:1.5b) | ✅ |
| Models tab shows catalog cards | ✅ |
| Download button queues pull | ✅ |
| Role assignment persists across reload | ✅ |
| AI commit message fills textarea | ✅ |
| Project rules injected (AGENTS.md present) | ✅ |

## Bugs found and fixed

1. **`Activity` type missing `"models"`** — fixed in `ui-store.ts` union and persistence guard.
2. **`ModelsIcon` missing from icons** — added SVG.
3. **`useChatStore` import missing in `ActivityBar`** — fixed import.
4. **`refresh` closure in `SourceControlView` called before `status` set** — `generateCommitMessage` reads `status?.files` safely with `??`.
5. **`InlineEditWidget` position** — uses `absolute` inside `section[data-testid="editor-surface"]` which is `relative`; confirmed correct.

## Known limitations / deferred to 0.6

- @ context mentions in composer (files, symbols, terminal output, git diff).
- Partial accept (word-by-word) for tab autocomplete.
- Ctrl+K in terminal.
- Undo All / Keep All in changed-files bar.
- Background agents in separate git worktrees.
- Fix with AI on diagnostics.
- Notepads.
- GPU/VRAM dashboard.
- Java language server.
- Writable split panes.
- Container sandbox.
- Silent installer Get-CimInstance fix.
