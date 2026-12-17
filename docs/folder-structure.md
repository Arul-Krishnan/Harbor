# Folder structure

Paths marked **now** exist and are part of the running Phase 1 application or its tests and docs. Paths marked **reserved** contain only a `PHASE.md` note. Nothing in a reserved directory is imported.

```text
.
├── README.md                          now  how to run Harbor
├── LICENSE                            now  Apache-2.0 for this repository
├── package.json                       now  workspace scripts
├── pnpm-workspace.yaml                now
├── docs/                              now  architecture and contracts
├── packages/contracts/                now  TypeScript contracts
│   ├── src/phase1.ts                  now  IPC, REST, and event types
│   ├── src/spec/                      now  types for later phases, no runtime
│   └── examples/                      now  JSON fixtures shared with pytest
├── apps/desktop/                      now  Electron + React
│   ├── src/main/                      now  window, IPC, watcher, API proxy
│   ├── src/preload/                   now  contextBridge
│   ├── src/shared/                    now  path and URL policy
│   ├── src/renderer/                  now  workbench UI
│   │   ├── features/welcome/          now
│   │   ├── features/shell/            now
│   │   ├── features/explorer/         now
│   │   ├── features/settings/         now
│   │   ├── features/search/           now  project search and replace
│   │   ├── features/editor/           now  Monaco editor, diff, snapshots
│   │   └── features/terminal/         now  node-pty terminal
│   └── e2e/                           now  Playwright Electron smoke
├── apps/backend/                      now  FastAPI
│   └── src/harbor_backend/
│       ├── api.py, app.py, ...        now  health, projects, websocket
│       ├── providers/                 reserved  Phase 4
│       ├── orchestration/             reserved  Phase 5
│       ├── agents/                    reserved  Phase 6
│       ├── indexing/                  reserved  Phase 7
│       ├── scanners/                  reserved  Phase 9
│       └── reports/                   reserved  Phase 11
├── scripts/                           now  setup, dev, python helper
├── docker/                            reserved  Phase 12 packaging
├── samples/notes-api/                 now  small FastAPI and React sample
└── .github/workflows/ci.yml           now  lint, types, unit tests, Electron smoke
```

## Desktop layout

`src/main` is the only place that imports Electron and talks to the disk. `src/shared` is pure and unit-tested. `src/preload` may only import `electron` and types. `src/renderer` is React. It reaches the machine through `window.harbor`.

## Backend layout

`create_app` builds an app from an explicit `Settings` object. Importing the package does not create a database in the home directory. `harbor_backend.main:create_runtime_app` is the uvicorn factory used by `scripts/dev.mjs`.

## Contracts

`@harbor/contracts` is the source of the Phase 1 JSON shapes and the TypeScript interfaces for later phases. Python models in `harbor_backend/schemas.py` accept the same camelCase payloads. `apps/backend/tests/test_contracts.py` loads `packages/contracts/examples`.
