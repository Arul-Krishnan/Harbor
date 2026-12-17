# Roadmap

These items are not scheduled as a phase and they are not implemented. They are recorded so later work does not lose them. None of them may introduce a required cloud model.

## Editing

- Inline ghost-text completion from a local fill-in-the-middle model, with a per-project off switch.
- Multi-cursor AI edits shown as one reversible diff.
- Next-edit suggestions that stay inside the selections the user already made.
- Semantic diff that understands a rename across a file, not only a text hunk.
- Split editors and an editor group layout.
- Vim and Emacs keybinding modes.
- Sticky diagnostics that deep-link to the log line.

## Input

- Local speech commands through a speech model running on this machine, for navigation and dictation. No hosted speech API.
- Command palette actions contributed by local extensions.

## Extensions

- A Harbor extension host with a documented API: commands, views, and language contributions.
- Compatibility with VS Code extensions is a research question, not a promise.
- Extensions are local packages. An extension cannot add a cloud model provider. The provider interface rejects non-loopback endpoints.
- Signed local skill packs for agents, reviewed before they are enabled.

## Collaboration

- Optional collaborative editing on a LAN or a user-run relay the user configures. No required vendor cloud.
- CRDT or operational transform for the editor, with the same diff and approval rules as a single user.
- Shared agent transcripts stored in the project’s local history, not on a hosted service.

## Models on the user’s hardware

- A benchmark harness that runs a fixed local prompt set and records tokens per second, time to first token, RAM, and VRAM on this machine.
- A recommendation of quantization from that benchmark, stored as a project lock entry: model id, checksum, license class, quantization.
- Local LoRA / QLoRA fine-tuning when the selected base license allows derivatives. The UI must show the base license before training starts.
- Speculative decoding and prompt cache when the engine supports them.
- Load and unload controls, including a memory ceiling that unloads a model instead of swapping to a hosted one.

## Workspace trust and safety

- A restricted mode for folders Harbor has not been asked to trust.
- Snapshot timeline with one-click rollback beyond the Phase 12 patch rollback.
- An audit log export of agent actions, scanner runs, and approvals.
- Encrypted local project notes.
- A policy file that can forbid commands, paths, and license classes without phoning home.

## Language intelligence

- Spring and FastAPI route maps.
- SQL explain-plan view fed by a local database the user connects.
- Image and screenshot understanding with a local vision model, after that model’s license is verified.
- SBOM and dependency-license diff using a local license database.
- Test selection from the changed symbols.

## Product polish

- High-contrast theme and full keyboard reach for every command.
- Localization.
- Portable mode that keeps the data directory next to the application.
- Multi-window and multi-project sessions.
- Wayland and fractional-scaling fixes found during packaging.
- Installers for Windows and Linux, covered by Phase 12 once the app is actually packaged.

## Explicitly out of scope

- OpenAI, Anthropic, Gemini, Copilot, Cursor, or any other hosted model as a required or fallback provider.
- Telemetry to a vendor cloud.
- Running model-written shell on the host without a sandbox and an approval step.
