# Desktop Standards

## TypeScript

- `tsconfig.json` has `"strict": true`. All new code must pass `pnpm typecheck` with zero errors.
- Never use `any` except in Monaco worker bootstrapping (`monaco-workers.ts`) or when wrapping an untyped third-party API — add a comment explaining why.
- Shared types between frontend and backend live in `packages/contracts/src/`. Import from `@harbor/contracts`, never duplicate types.
- Run typecheck: `pnpm --filter @harbor/desktop typecheck` or `pnpm typecheck` from repo root.

## React Component Rules

- Every panel-level component (`ChatPanel`, `EditorView`, `AgentsView`, etc.) must be wrapped in an `ErrorBoundary`. The shared boundary is `apps/desktop/src/renderer/components/ErrorBoundary.tsx`.
- Use functional components with hooks only. No class components.
- State that is shared across panels lives in Zustand stores under `apps/desktop/src/renderer/store/`. Never use React context for cross-panel state.
- Side effects that call the backend go in store actions or custom hooks, never directly in render.
- Never call `window.harbor` (the preload bridge) from inside a React component — call it from a store action or a `useEffect` with proper cleanup.

## Chat Panel

- The chat panel is `apps/desktop/src/renderer/features/chat/ChatPanel.tsx`.
- Approval cards must be clickable: `Approve` and `Deny` buttons that call `window.harbor.agentResume(runId, {allow: true})` and `window.harbor.agentResume(runId, {allow: false})`.
- There is exactly one `Stop` button per active run. It calls `window.harbor.agentStop(runId)`. Never render multiple stop buttons.
- The thread timeline shows stage names from `AgentState.stage`. Map them to human labels: `classify→Analyzing`, `understand→Understanding`, `gather→Reading files`, `clarify→Clarifying`, `plan→Planning`, `act→Editing`, `verify→Verifying`, `report→Summarizing`.
- The thinking indicator (spinner) is shown while `stage` is not `done` and `stopped` is false.

## Monaco Editor

- Monaco is initialized in `apps/desktop/src/renderer/features/editor/monaco-env.ts` and `monaco-workers.ts`. Never re-initialize it.
- Inline edit widget is `InlineEditWidget.tsx`. It overlays the editor; use `editor.addContentWidget`, not a DOM portal.
- Diff decorations for Review mode: use `editor.deltaDecorations` with `className: 'harbor-diff-added'` / `harbor-diff-removed'`. Sync decoration ranges with the `changed_files` list from the chat store.
- Do/Undo/Redo for inline edits use `editor.getModel().pushEditOperations` with an undo stop — never `setValue` which clears undo history.
- Tab autocomplete ghost text is in `tab-autocomplete.ts`. It uses `editor.createDecorationsCollection` with `inlineClassName`. Never block the main thread for FIM requests — use `AbortController` to cancel stale requests.

## Electron Main Process

- IPC handlers are registered in `apps/desktop/src/main/index.ts`. Every new handler must be added to the allowlist in the preload (`apps/desktop/src/preload/index.ts`).
- File operations go through `file-service.ts`. Path policy (escape prevention) is in `apps/desktop/src/shared/path-policy.ts` and `contained-path.ts`. Always validate paths before any file I/O.
- The backend proxy is `backend-proxy.ts`. It forwards HTTP and WebSocket to `127.0.0.1:8765` with the bearer token. Never expose the token to the renderer.
- `cloud-keys.ts` uses `safeStorage.encryptString` / `decryptString`. Never store keys in plain text.
- Terminal PTY is in `terminal-host.ts`. The 30-minute limit is enforced by `terminal-policy.ts`. Never allow model-written commands to execute without user review.

## Git Panel

- Source control view: `apps/desktop/src/renderer/features/source/SourceControlView.tsx`.
- The AI commit message button calls `POST /api/v1/chat/commit` and displays the result in the commit message input. Never auto-commit — the user must click the commit button.
- Never show a ✓ status on a file that has unstaged changes.

## Vite / Build

- Vite config: `apps/desktop/electron.vite.config.ts`. Renderer, main, and preload are separate entry points.
- Never import Node built-ins (`fs`, `path`, `child_process`) in renderer code. The renderer bundle must be browser-compatible.
- CSS lives in `apps/desktop/src/renderer/styles/globals.css`. Use CSS variables for theme colors — never hardcode hex values in component styles.

## Testing Standards

- Vitest for unit/component tests. Config: `vitest.renderer.config.ts` (renderer) and `vitest.main.config.ts` (main process).
- Playwright for E2E: `apps/desktop/e2e/` and `playwright.config.ts`.
- Every new UI feature needs at least one Vitest component test and one Playwright E2E test.
- Run all desktop tests: `pnpm --filter @harbor/desktop test`
- Run E2E: `pnpm --filter @harbor/desktop test:e2e`
- ESLint config: `apps/desktop/eslint.config.mjs`. Run: `pnpm --filter @harbor/desktop lint`
- Never mock `window.harbor` with a partial object — use the full typed interface from `packages/contracts`.
