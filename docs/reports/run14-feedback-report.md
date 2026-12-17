# Models, language servers, and the terminal

Review date: 2026-11-26. Harbor 0.4.0.

## Root causes

The chat prompt was a one-line input inside a panel whose body was not a flex column, so at the panel's height the box was easy to miss and had no guaranteed height. The panel body is now a flex column, and the prompt is a textarea with a minimum height. An end-to-end test requires that height to be greater than 40 pixels, types into it, and sends.

The terminal on Windows was started with a Unix shell path, and a Linux rebuild of node-pty could be packed ahead of the Windows prebuild. The shell is now chosen from PowerShell, Command Prompt, Git Bash, or WSL, with PowerShell as the Windows default. The Windows package uses the unpacked `win32-x64` `pty.node`, which is a PE32+ DLL. On this Linux machine the integrated terminal ran `echo harbor-terminal-ok`.

"No language server is configured" was the real message: only a hand-written `language-servers.json` started a server, and TypeScript stopped at Monaco's built-in service. The app now bundles typescript-language-server, Pyright, and the VS Code JSON, HTML, and CSS servers. A unit test opens `bad.ts` and gets a type error from the TypeScript server.

## What changed

- First-run wizard: RAM and GPU detection, Ollama status, the 8 GB recommendations (Qwen2.5-Coder 7B, Qwen3 4B, Qwen3 0.6B, nomic-embed-text), optional DeepSeek-R1 7B, one-click download, and an advanced section for Ollama, llama.cpp, and vLLM addresses.
- Models API: list Ollama, pull with progress, delete, start Ollama when the binary is found, and test an engine. Downloads stay an explicit action. The app still runs offline.
- Model picker in the chat panel, remembered per mode, and a status-bar picker. A cloud id is sent only when that model is selected.
- Catalog: MIT DeepSeek-R1 Qwen distills at 1.5B, 7B, and 14B, plus the existing 32B and full R1. DeepSeek-V3 0324 is MIT. The original V3 `LICENSE` URL returned 404, so it is excluded. The 8B and 70B distills use another base license and are excluded. gpt-oss 20B and 120B are Apache-2.0. `<think>` blocks are stripped before the answer is parsed. The 1.5B GGUF has a checksum taken from the Hugging Face LFS oid.
- Optional cloud, off by default: Groq free plan (gpt-oss 20B and 120B), OpenRouter `openai/gpt-oss-120b:free`, and SambaNova's free gpt-oss 120B. Keys are encrypted with `safeStorage` and redacted from errors. A notice is required before the first cloud send. There is no fallback from local to cloud. Qwen and DeepSeek hosted APIs, Hugging Face credits, Cerebras, and Ollama Cloud were not listed because they are paid, credit-limited, or not verified as a standing free tier. Restricted licenses stay out.
- Language servers for TypeScript, JavaScript, Python, JSON, HTML, and CSS, with diagnostics, hover, completion, definition, rename, and format. Java is not bundled.

## What was exercised

`pnpm check` passed: ESLint, TypeScript, 15 renderer tests, 41 main-process tests, 66 API tests, and 14 Electron tests. Two real-model tests stay skipped.

The new Electron test shows the wizard, types in the prompt, sends, and runs a terminal command. The TypeScript language server test reports `Type 'number' is not assignable to type 'string'`. The 0.4.0 AppImage returned health 200.

## Screenshots

- Wizard: `run14-01-wizard.png`
- Cloud setup: `run14-02-cloud.png`
- Agent prompt: `run14-03-prompt.png`
- Terminal command: `run14-04-terminal.png`

## Remaining gaps

Java has no bundled language server. The second editor pane is still read-only. Outline symbols are still a line pattern. The shortcut editor does not cover every command. Cloud coverage is only the free gpt-oss copies that were verified; Qwen and DeepSeek stay local. Wine still cannot complete a silent NSIS install or keep the Harbor window up. The API health version is still `0.1.0`.

## Release files

| File | Bytes | sha256 |
| --- | --- | --- |
| harbor-0.4.0-linux.AppImage | 212,552,938 | `6e372a45707e94a2721d8e607b2b1a5dee5c68cdce89fc69b2c779845fba8f04` |
| harbor-0.4.0-windows-setup.exe | 204,441,337 | `1ef0a7a7a60742ef67a1d7d23d3ca1cd336e34d05d1fc75e8c8b951230b25e7c` |

The AppImage is 15 parts and the setup program is 14 parts. `harbor-source.zip` is the git archive of this commit. Its sha256 is in `SHA256SUMS.txt`.

## Counts

| | |
| --- | --- |
| Renderer unit tests | 15 passed |
| Main-process unit tests | 41 passed |
| API tests | 66 passed |
| Electron end-to-end | 14 passed, 2 skipped |
| Open high | 0 |
