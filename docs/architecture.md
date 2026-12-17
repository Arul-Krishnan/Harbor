# Architecture

Harbor is a local-first desktop IDE. Phase 1 is the workbench: a secure Electron shell, a project explorer, and a loopback FastAPI service that remembers folders in SQLite. Later phases add models, agents, retrieval, and scanners behind the contracts in `packages/contracts`. Those phases are specified here and are not implemented.

Nothing in the running application calls a cloud language model. There is no cloud fallback.

## System context

```mermaid
flowchart LR
  user[Person on this computer]
  subgraph desktop [Electron desktop]
    renderer[React workbench]
    preload[contextBridge preload]
    main[Main process]
  end
  subgraph local [Loopback only]
    api[FastAPI]
    db[(SQLite)]
  end
  disk[Project folders]

  user --> renderer
  renderer --> preload
  preload --> main
  main --> disk
  main -->|Bearer token over 127.0.0.1| api
  api --> db
```

The renderer cannot use Node, cannot open a shell, and cannot choose an arbitrary URL. The main process owns the filesystem and the only connection to the API.

## Phase 1 runtime

```mermaid
sequenceDiagram
  participant UI as Renderer
  participant Main as Electron main
  participant API as FastAPI
  participant DB as SQLite
  UI->>Main: openProject()
  Main->>Main: native folder dialog or e2e root
  Main->>Main: realpath, allowlist, start watcher
  Main-->>UI: ProjectSession
  UI->>Main: POST /api/v1/projects
  Main->>API: Authorization Bearer local token
  API->>DB: upsert by canonical path
  API-->>Main: project record
  API-->>Main: websocket project.upserted
  Main-->>UI: event
  UI->>Main: listDirectory(rootId, relative)
  Main->>Main: reject escape and ignored segments
  Main-->>UI: entries
```

## Security boundary

```mermaid
flowchart TB
  subgraph untrusted [Not trusted with Node or a shell]
    page[Renderer origin]
  end
  subgraph trusted [Trusted local processes]
    main[Electron main]
    api[FastAPI on 127.0.0.1]
  end
  page -->|allowlisted IPC| main
  main -->|token file mode 0600| api
  api -->|refuse non-loopback bind| api
```

Phase 1 threat model:

- The renderer is our own page. It is still sandboxed: `contextIsolation`, `sandbox`, no `nodeIntegration`, navigation locked to the dev server or the packaged file, and a content-security policy.
- IPC methods are a fixed set. The preload does not expose `ipcRenderer` itself.
- Directory reads use a session root id plus a relative path. `..`, absolute paths, null bytes, backslashes, and ignored directory names are rejected. The resolved real path must stay inside the opened root. Symlinked directories are shown and are not followed.
- The API binds to loopback unless `HARBOR_ALLOW_REMOTE=1`. Every HTTP route and the websocket require the local bearer token. A website in a normal browser cannot read the token file.
- The desktop process proxies HTTP and websocket traffic, so the token is not required in renderer JavaScript for those calls. The preload still reads the theme synchronously; it does not read the token.
- Phase 1 does not execute shell commands. Later phases must not run model-written commands on the host. That rule is part of the safety contract, not a Phase 1 feature.
- Logs may contain local project paths. They must not contain the auth token or file contents.

## Future orchestration

This diagram is the target for Phases 5–11. No agent, model, or scanner runs today.

```mermaid
flowchart TD
  pm[Project manager]
  arch[Architect]
  senior[Senior developer]
  impl[Backend and frontend]
  dbeng[Database engineer]
  tests[Test agent]
  review[Code review]
  sec[Security]
  perf[Performance]
  lead[Technical lead]
  bugs[Bug fixer]
  user[Human approval]

  pm --> arch --> senior --> pm
  pm --> impl --> dbeng --> tests
  tests --> review --> sec --> perf --> lead
  lead -->|reject| bugs --> tests
  lead -->|accept| user
```

Dev agents do not approve their own changes. The technical lead consumes scanner rows and agent notes. A finding that claims scanner evidence must reference a `ScannerResult` produced by a tool process.

```mermaid
flowchart LR
  tool[Scanner process]
  row[ScannerResult row]
  agent[Review agent]
  finding[Finding]
  tool -->|stdout parsed, not invented| row
  row --> agent
  agent -->|correlate and explain| finding
```

## Model serving

Phase 4 introduces engines behind `ModelProvider`. Agents depend on that interface, not on Ollama, llama.cpp, vLLM, or Transformers directly. A provider endpoint must be loopback. The catalog is data supplied by the user or a reviewed catalog file. Model ids and filesystem paths are not hardcoded in source.

## Persistence

Phase 1 schema, migration `1`:

- `schema_migrations(version, applied_at)`
- `projects(id, name, root_path unique, created_at, last_opened_at)`

The database file is `$HARBOR_DATA_DIR/harbor.db` (default `~/.harbor/harbor.db`) in WAL mode. At most 50 recent projects are kept. Availability is computed by checking that the directory still exists; it is not stored.

Later phases add tables by new migrations. They are not created yet.

## Processes

| Process | Role in Phase 1 |
| --- | --- |
| Electron main | Window, dialog, path policy, watcher, API proxy |
| Preload | Typed `window.harbor` bridge |
| Renderer | Workbench, welcome, explorer, commands, themes |
| FastAPI | Health, project history, websocket events |
| SQLite | Recent projects |

Default API address: `http://127.0.0.1:8765`. Renderer dev server: `http://127.0.0.1:5197`. The renderer URL is only the Vite host; folder access works in the Electron window.

## Decisions

- Apache-2.0 for Harbor's own code. Model and scanner licenses are separate and documented in `docs/licensing.md`.
- Hash routing so the packaged `file://` window and the dev server share one router.
- Recent projects go through the API, not a private Electron database, so the contract is testable without a window.
- Chokidar 3 watches the opened root and skips heavy directories (`node_modules`, `.git`, virtualenvs, build outputs). Those names are also refused if the renderer asks for them directly.
- Theme preference is stored in `localStorage` and in `$HARBOR_DATA_DIR/ui.json` so the next window can paint the right background before React loads.
