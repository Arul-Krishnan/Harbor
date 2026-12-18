# Harbor IDE — Project Scope & Roadmap

**License:** Apache-2.0  
**Category:** Local-first Desktop AI IDE  
**Repository:** `D:\ide\source\harbor-source.0.4.0`  
**Target Hardware:** Windows 11, NVIDIA GPU (8 GB VRAM), 16 GB RAM  

---

## 1. Vision & Principles

Harbor is a fast, local-first desktop AI IDE that gives developers full agentic coding capabilities without requiring a cloud subscription or sending private source code off their machine.

- **Local-first by default:** Local Ollama (`http://localhost:11434`) is the default provider.
- **No automatic cloud/paid fallback:** Cloud and paid providers are strictly opt-in. Harbor never falls back from local to cloud or from free to paid automatically.
- **Honest execution:** No fake checkmarks (`✓`), no silent failures, no stubbed features, and no wiped code on edits.
- **Production quality:** Fast startup, clean IDE ergonomics, full test coverage, and standalone Windows packaging (NSIS installer + portable zip).

---

## 2. Architecture & Tech Stack

| Layer | Technology | Details |
|---|---|---|
| **Desktop App** (`apps/desktop`) | Electron, React, Vite, TypeScript, Monaco Editor | Multi-tab editor, file tree, integrated terminal (cmd/PowerShell), AI chat, Review diff UI, Git panel, Bots & Workflows |
| **Backend** (`apps/backend`) | FastAPI, LangGraph, SQLite | Runs locally on `127.0.0.1:8765`, auto-starts/stops with Electron (process-tree cleanup on Windows) |
| **Persistence** | SQLite (`%APPDATA%\Harbor\`) | Project-scoped chat history, per-project memory, LangGraph `AsyncSqliteSaver` checkpoints, Review file snapshots, usage stats |
| **Model Providers** | Ollama (default), OpenAI-compatible, Gemini, Anthropic | Live model discovery (`/api/tags`, `/v1/models`) + manual model ID entry; optional free/paid cloud presets |
| **Packaging** | `electron-builder` (`electron-builder.win.yml`) | Standalone Windows NSIS installer + portable zip with bundled Python backend |

---

## 3. Recommended Local & Hybrid Model Roles (8 GB VRAM)

| Role | Default Local Model | Optional Hybrid Free Cloud |
|---|---|---|
| **Coding & File Edits** | `qwen2.5-coder:7b` | Keep local so code stays on machine |
| **Planning & Architecture** | `qwen3:4b` or `qwen3:8b` | Gemini Flash / Groq 70B (opt-in with consent) |
| **Routing / Classification** | `qwen3:0.6b` (rule-based first) | — |
| **Inline Autocomplete (FIM)** | `qwen2.5-coder:1.5b` | — |
| **Code Search Embeddings** | `nomic-embed-text` | — |
| **Chat-only Reasoning** | `deepseek-r1:7b` | — |

---

## 4. Non-Negotiable Security Rules

- Default to `127.0.0.1` (localhost) only. Never expose Ollama or the Harbor backend publicly by default.
- Validate all API requests and confine file/command operations to the active project root unless explicitly approved.
- Protect sensitive source files (`.env`, keys, credentials).
- Do not transmit code to external services without explicit per-project user consent (revocable in Settings).
- Store API keys only in Electron `safeStorage` / Windows Credential Manager — never in plain text files or logs.
- Do not log secrets or source code.
- Restrict outbound network access to configured providers only.
- Require explicit user approval (`interrupt()`) for destructive or external actions (shell commands, file deletions, `git push`, force operations).

---

## 5. Release Milestones & Scope

### v0.5 — Reliable Agent Core (Current Priority)
- **Honest Agent Pipeline (LangGraph):**
  - Modes: `Ask` (strictly read-only), `Plan` (plan-only with "Execute plan"), `Agent` (full execution). UI mode always overrides classifier.
  - Stages: Classify → Understand → Gather → Clarify → Plan → Work → Verify → Report with live streaming and accurate timings.
  - Deterministic `create_file` and `edit_file` for 7B models (no "model returned done with no tool call" failures).
  - Deduplicated, merge-safe edits (never wipe existing code or append duplicate lines/imports; >30% deletion guard).
  - Clean planner output: no blank steps, no duplicate steps, Windows-native venv/shell commands, background server handling with readiness checks.
  - Working approval cards (`Allow`, `Allow always`, `Deny`) backed by LangGraph `interrupt()` + `AsyncSqliteSaver` resume.
  - Single working **Stop** button cancelling LLM streams and child process trees within 2s.
- **Context Gathering:** Real filesystem checks, automatic cache invalidation on file changes, active file/selection + key project files.
- **Project-wise Chat History & Memory:**
  - Chat history strictly scoped per project (with optional "All projects" filter).
  - Persistent per-project memory (`BaseStore` / SQLite) automatically loaded in Gather/Plan and editable in UI.
- **Inline Do / Undo / Redo for AI Edits:**
  - Byte-exact before/after snapshots (CRLF/LF and BOM preserved).
  - Per-hunk and per-file **Keep (Do)**, **Undo**, and **Redo** inline in Monaco, synced with the Review panel.

### v0.6 — Speed & Multi-Provider Support
- **Speed Targets (local 8 GB VRAM):**
  - Classify < 100ms (rule-based), Gather < 3s, Understand < 10s, Plan < 30s, App window < 3s, Backend ready < 5s.
  - Keep one model loaded (`keep_alive: 30m`, `OLLAMA_NUM_PARALLEL=1`), warn if `/api/ps` shows CPU offload.
- **Providers & Models:**
  - Adapters for Ollama, OpenAI-compatible, Google Gemini, Anthropic, plus custom base URLs.
  - Free-tier presets (Groq, Gemini, OpenRouter `:free`, Cerebras, Mistral, GitHub Models, HF, NVIDIA NIM, Cloudflare) + paid presets.
  - Live model fetching + manual model ID entry, grouped picker with badges (`LOCAL`, `FREE`, `TOOLS`, `VISION`), 429 retry handling, daily usage tracking & caps.
  - Optional Fast Mode (fast cloud planner + local coder, with consent).

### v0.7 — Code Intelligence
- Tree-sitter symbol index (TS/TSX/JS/Python) updated incrementally by file watcher.
- Local embeddings (`nomic-embed-text`) + hybrid BM25/vector search in SQLite.
- `@file`, `@folder`, `@symbol` mentions in chat with token-budget trimming.
- LSP diagnostics integration and `.harbor/rules.md` / `AGENTS.md` project rules.

### v0.8 — Editor & Full Git Workflow
- **Git Panel & Backend:**
  - Branch switcher, create/checkout/delete/merge, Fetch, Pull (`--ff-only` / `--rebase`), Push (upstream setup + force-push guard), Stash push/pop/drop, Commit history.
  - Staged / Unstaged / Untracked / Merge Conflict sections with Monaco side-by-side diff and hunk-level stage/discard.
  - Explorer file tree Git badges (`M`, `A`, `D`, `U`, `C`) and AI-assisted commit message drafting (never auto-commits).
- **Editor Productivity:** Inline `Ctrl+K` edit, FIM autocomplete (`qwen2.5-coder:1.5b`), Problems panel, multi-terminal management.

### v0.9 — Bots, Workflows & MCP
- Global (SQLite) and project (`.harbor/bots/*.yaml`) bots with `{{project}}`, `{{selection}}`, `{{rules}}` templates.
- Starter bots: Coder, Debugger, Refactorer, Test Writer, Reviewer.
- Team Run & Multi-step Workflows (`.harbor/workflows/`): Feature Delivery, Bugfix Triage, Security Audit + Fix, Architecture Debate, Release Check — sequential on 8 GB GPU with model preflight and max 3 review loops.
- MCP tool server integration with explicit permission boundaries.

### v1.0 — Production Release
- DAP debugger integration.
- Security audit, auto-update support, comprehensive documentation.
- `harbor-eval` benchmark suite (15+ real coding tasks) + full Playwright E2E suite.
- Verified clean-machine Windows 11 NSIS installer and portable zip smoke tests.

---

## 6. Harbor Development Agents & Workflow

| Agent | Role | Scope |
|---|---|---|
| **Harbor Planner** | Scope & Architecture | Read-only analysis, file-level plans, acceptance criteria |
| **Harbor Backend** | Backend Engineer | FastAPI, LangGraph, SQLite, providers, Git endpoints, pytest |
| **Harbor Desktop** | Frontend Engineer | Electron, React, TypeScript, Monaco, IPC, Playwright E2E |
| **Harbor Reviewer** | QA & Security Auditor | Lint, typecheck, test verification, security & honesty checks |
| **Harbor Release** | Git & Packaging | Branches, commits, pull/push, changelog, Windows NSIS/portable build |

**Standard Development Loop:**
1. Pull latest `main` (`git pull --ff-only origin main`).
2. Create a feature/fix branch (`git checkout -b feat/<topic>`).
3. Plan scope and acceptance criteria before editing.
4. Implement in small, verifiable parts (Backend → UI).
5. Run lint, typecheck, unit tests, and E2E tests.
6. Review against Security Rules and Definition of Done.
7. Commit, push branch, merge to `main`, and verify Windows build.

---

## 7. Definition of Done

A feature or fix is **Done** only when:
1. Root cause and changed files are documented (file and line).
2. Zero placeholders, stubs, or removed features.
3. All unit, integration, and Playwright E2E tests pass.
4. Lint and TypeScript typecheck pass with zero errors.
5. Security rules are verified (localhost-only, no secret/code leaks, no auto cloud fallback).
6. Windows NSIS installer and portable zip build cleanly and pass smoke testing.
