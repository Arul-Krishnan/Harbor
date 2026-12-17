# Security

Harbor Phase 1 is a local IDE shell. It does not run models or scanners.

## Reporting

Report vulnerabilities privately to the maintainers of your fork until a public contact is published. Do not open a public issue with an exploit.

## What the current build guarantees

- The API binds to `127.0.0.1` unless `HARBOR_ALLOW_REMOTE=1`.
- HTTP and websocket calls require the token in the data directory.
- The renderer has no Node integration and no generic IPC channel.
- Folder listing cannot escape the opened root or follow a symlink out of it.
- No shell command is executed on your behalf.

## What it does not guarantee yet

Sandboxing of model-written commands, container isolation, and approval prompts for deletes and installs are Phase 12 requirements. They are not present. Do not point a later agent build at a production checkout until those controls exist.

See `docs/architecture.md` for the threat model.
