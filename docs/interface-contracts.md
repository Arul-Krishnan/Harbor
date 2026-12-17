# Interface contracts

Phase 1 routes and IPC are implemented. Provider, agent, scanner, and finding types live in `packages/contracts/src/spec` and have no runtime.

JSON uses camelCase. Errors use one envelope:

```json
{ "error": { "code": "invalid_path", "message": "Path is not a directory." } }
```

Authenticated requests send `Authorization: Bearer <token>`. The token is created in `$HARBOR_DATA_DIR/auth.token`. The desktop main process reads it. Do not log it.

## REST

Base URL `http://127.0.0.1:8765/api/v1`.

| Method | Path | Status | Body |
| --- | --- | --- | --- |
| GET | `/health` | 200 | `HealthResponse` |
| GET | `/meta` | 200 | `MetaResponse` |
| GET | `/projects` | 200 | `{ "projects": ProjectRecord[] }` sorted by last open |
| POST | `/projects` | 201 created, 200 updated | `{ "rootPath" }` → `ProjectRecord` |
| GET | `/projects/{id}` | 200 / 404 | `ProjectRecord` |
| POST | `/projects/{id}/touch` | 200 | `ProjectRecord` |
| DELETE | `/projects/{id}` | 204 | empty |

`POST /projects` resolves the path on this machine, stores the canonical directory, and updates `lastOpenedAt` when the folder was already known. Relative paths, missing paths, and files are `400 invalid_path`. A non-UUID id is `400 invalid_request`. A missing id is `404 project_not_found`. A missing or wrong token is `401 unauthorized`.

Health:

```json
{
  "status": "ok",
  "version": "0.1.0",
  "service": "harbor-backend",
  "phase": 1,
  "offlineCapable": true,
  "uptimeSeconds": 1.5,
  "database": "ok",
  "bindHost": "127.0.0.1"
}
```

Project:

```json
{
  "id": "6b0b1c2e-3f4a-4d5e-8f70-112233445566",
  "name": "demo",
  "rootPath": "/home/dev/demo",
  "createdAt": "2026-11-25T12:00:00.000000Z",
  "lastOpenedAt": "2026-11-25T12:05:00.000000Z",
  "available": true
}
```

`available` is false when the directory is gone. The row stays until the user removes it. The service keeps 50 rows.

Meta lists `networkRequired` features. In Phase 1 both `model-download` and `vulnerability-db-update` have `implemented: false`.

## WebSocket

`GET /api/v1/events`, then one text frame:

```json
{ "type": "auth", "token": "<token>" }
```

The server waits `HARBOR_AUTH_TIMEOUT_SECONDS` (default 5). Failure closes with code `4001` after an `error` event. Success sends `hello`, then `heartbeat` on `HARBOR_HEARTBEAT_SECONDS` (default 15), plus:

```json
{ "type": "project.upserted", "payload": { } }
{ "type": "project.removed", "payload": { "id": "..." } }
```

## Desktop IPC

`window.harbor` is the only bridge. Implemented methods:

| Method | Behavior |
| --- | --- |
| `getRuntime` | version, platform, backend URL, data dir |
| `getUiPreference` / `setUiPreference` | theme |
| `openProject` | native directory dialog, or `HARBOR_E2E_ROOT` when `HARBOR_E2E=1` and the app is not packaged |
| `reopenProject` | allowlist an existing directory |
| `closeProject` | stop the watcher |
| `listDirectory` | children of a relative path inside an allowlisted root |
| `showInFolder` / `copyPath` | file manager and clipboard |
| `backendRequest` | proxied HTTP to the loopback API |
| `getBackendStatus` | last connection state |
| `onBackendStatus` / `onBackendEvent` / `onFsEvent` / `onMenuCommand` | subscriptions |

`listDirectory` returns:

```json
{
  "entries": [
    {
      "name": "src",
      "relativePath": "src",
      "kind": "directory",
      "size": null,
      "modifiedAt": "2026-11-25T12:00:00.000Z"
    }
  ],
  "truncated": false
}
```

`kind` is `file`, `directory`, or `symlink`. More than 5,000 visible entries set `truncated`. Ignored names include `node_modules`, `.git`, virtualenvs, and build outputs. See `IGNORED_DIRECTORY_NAMES`.

Filesystem events: `created`, `deleted`, `changed`, `ready`, `error`, with `rootId` and a relative path.

Menu command ids match the command palette: `file.openFolder`, `project.close`, `view.commandPalette`, `view.explorer`, `view.search`, `view.settings`, `view.toggleSidebar`, `view.togglePanel`, `theme.toggle`, `help.about`.

## Model provider

Specified, not implemented. See `packages/contracts/src/spec/provider.ts`.

- Capabilities: `coding`, `reasoning`, `lightweight`, `embedding`, `vision`.
- Engines: `ollama`, `llama.cpp`, `vllm`, `transformers`.
- `ModelProvider.generate` and `embed` take an `AbortSignal` and a local model id.
- `LoopbackEndpoint.kind` is `loopback`. Cloud hosts are out of contract.
- `LicenseClass` separates `osi-permissive` from `open-weight-restricted`, `source-available`, `proprietary`, and `unverified`.
- `ModelAssignment` is `fixed`, `routing`, or `fallback-chain` over local catalog ids.

## Agent registry

Specified, not implemented. See `packages/contracts/src/spec/agents.ts`.

`AgentDefinition` includes id, name, role, description, system prompt, model assignment, tools, skills, permissions, timeout, max retries, token budget, and output schema.

`AgentPermissions.network` and `approveOwnChanges` are the literal `false`. A definition that tries to set them true does not type-check.

`TaskState` tracks status, attempt, token counts, and the last error.

## Scanner results

Specified, not implemented. See `packages/contracts/src/spec/scanners.ts`.

```json
{
  "id": "scan-result-id",
  "scanner": "semgrep",
  "scannerVersion": "1.0.0",
  "ruleId": "python.lang.security.audit",
  "file": "app/main.py",
  "line": 42,
  "severity": "High",
  "evidence": "tool output excerpt",
  "executionStatus": "success",
  "startedAt": "2026-11-25T12:00:00.000000Z",
  "finishedAt": "2026-11-25T12:00:02.000000Z",
  "rawFingerprint": "sha256-of-canonical-tool-row"
}
```

`executionStatus` is `success`, `failed`, `skipped`, or `timed-out`. An agent may cite these ids. It may not insert them without a scanner run.

## Findings

Specified, not implemented. See `packages/contracts/src/spec/findings.ts`.

| Field | Values |
| --- | --- |
| severity | Critical, High, Medium, Low, Informational |
| file, method, line | location, nullable when the finding is project-wide |
| description, evidence, rootCause, businessImpact, recommendation | text |
| suggestedCode | optional patch text, never applied without a diff |
| confidence | 0 to 1 |
| validationStatus | unreviewed, confirmed, rejected, needs-evidence, duplicate |
| scannerResultIds | links to tool rows |
| createdBy | `{ "kind": "scanner" \| "agent", "id": "..." }` |

Reports are `pdf`, `html`, or `json` artifacts. They are not generated in Phase 1.
