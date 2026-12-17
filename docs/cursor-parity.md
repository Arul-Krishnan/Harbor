# Cursor parity

| Cursor feature | Harbor equivalent | Status |
|---|---|---|
| Right-side chat panel | `ChatPanel` (right aside, `Ctrl+Shift+L`) | ✅ 0.5.0 |
| Session tabs | `useChatStore` sessions, persisted in localStorage | ✅ 0.5.0 |
| Chat history search | Search input in session tabs | ✅ 0.5.0 |
| Thread timeline with thinking steps | `MessageBubble` with thinking indicator and explored-files row | ✅ 0.5.0 |
| Changed-files bar (Undo All / Keep All / Review) | `ChangedFilesBar` with all three buttons | ✅ 0.5.0 |
| Composer multiline textarea | `Composer` with Ctrl+Enter submit | ✅ 0.5.0 |
| Mode picker (Agent / Ask / Plan) | Ask / Edit / Agent / Plan buttons in Composer | ✅ 0.5.0 |
| Model picker | Per-mode model select in Composer | ✅ 0.5.0 |
| @ context (files, git diff) | @ button in Composer → file picker + git diff attachment | ✅ 0.5.0 |
| @ context (symbols, docs, terminal output) | Planned 0.6 | 🔲 |
| Tab autocomplete (ghost text) | `registerTabAutocomplete` → `/api/v1/autocomplete` (FIM) | ✅ 0.5.0 |
| Partial accept (word-by-word) | Alt+Right → `editor.action.inlineSuggest.acceptNextWord` | ✅ 0.5.0 |
| Ctrl+K inline edit in editor | `InlineEditWidget` triggered by Ctrl+K | ✅ 0.5.0 |
| Ctrl+K inline edit in terminal | `TerminalView` inline edit bar (⌘K button) | ✅ 0.5.0 |
| Checkpoints (restore workspace) | `handleRestore` in ChatPanel restores file snapshots to message timestamp | ✅ 0.5.0 |
| Project rules (.cursor/rules, AGENTS.md) | `.harbor/rules/*.md` + `AGENTS.md` injected via `load_project_rules` | ✅ 0.5.0 |
| Plan mode (editable plan before edits) | Plan mode in chat → `steps[]` response | ✅ 0.5.0 |
| Background agents (separate worktrees) | `POST /api/v1/background-agents` + worktree UI in AgentsView | ✅ 0.5.0 |
| AI commit messages | ✦ AI message button in Source Control → `/api/v1/git/commit-message` | ✅ 0.5.0 |
| Fix with AI (diagnostics) | ✦ Fix button on each problem row in Problems panel | ✅ 0.5.0 |
| Fix with AI (terminal errors) | Ctrl+K terminal inline edit describes and generates the fix command | ✅ 0.5.0 |
| Notepads (saved reusable context) | `NotepadsView` in sidebar (Ctrl+Shift+N), stored in localStorage | ✅ 0.5.0 |
| Models tab (Extensions-style) | `ModelsView` in sidebar, activity bar icon | ✅ 0.5.0 |
| Per-role model assignment | Role assignment grid in ModelsView, persisted in localStorage | ✅ 0.5.0 |
| One-click download with progress | Pull button + polling in ModelsView | ✅ 0.5.0 |
| Cloud models (off by default, own key) | Cloud section in ModelsView + ModelWizard | ✅ 0.4.0 |
| GPU/VRAM dashboard | Runtime section in ModelsView → `/api/v1/models/runtime` | ✅ 0.5.0 |
| Java language server (Eclipse JDT LS) | Planned 0.6 | 🔲 |
| Real outline symbols from LSP | Planned 0.6 (regex fallback in 0.4) | 🟡 partial |
| Writable split editor panes | Secondary pane now writable with Ctrl+S save | ✅ 0.5.0 |
| Container sandbox for agent commands | Planned 0.6 | 🔲 |
| Silent installer (no Get-CimInstance crash) | Custom NSIS hook + safe PowerShell Python discovery | ✅ 0.5.0 |

Legend: ✅ done · 🟡 partial · 🔲 planned
