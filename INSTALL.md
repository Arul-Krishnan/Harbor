# Harbor 0.4.0

The desktop package starts its own API on `http://127.0.0.1:8765` unless `HARBOR_PORT` is set. The API health payload reports backend version `0.1.0`. Project history and the API token live in `~/.harbor` (`%USERPROFILE%\.harbor` on Windows). Override that directory with `HARBOR_DATA_DIR`. Installing 0.4.0 over 0.3.0 keeps that folder, including settings.

Logs on Windows are written to `%APPDATA%\Harbor\logs`. On Linux they are in the data directory's `logs` folder.

The Linux AppImage and the Windows setup program are split into parts of at most 15,000,000 bytes. `harbor-source.zip` is one file. Join the parts in order, then check `SHA256SUMS.txt`.

This AppImage was opened on the build machine. `GET /api/v1/health` returned 200 with `"status":"ok"` and `"database":"ok"`.

## Join the downloads

Linux or macOS:

```bash
cat harbor-0.4.0-linux.AppImage.?? > harbor-0.4.0-linux.AppImage
chmod +x harbor-0.4.0-linux.AppImage
sha256sum -c SHA256SUMS.txt
```

Windows PowerShell, for the installer:

```powershell
cmd /c copy /b harbor-0.4.0-windows-setup.exe.01+harbor-0.4.0-windows-setup.exe.02+harbor-0.4.0-windows-setup.exe.03+harbor-0.4.0-windows-setup.exe.04+harbor-0.4.0-windows-setup.exe.05+harbor-0.4.0-windows-setup.exe.06+harbor-0.4.0-windows-setup.exe.07+harbor-0.4.0-windows-setup.exe.08+harbor-0.4.0-windows-setup.exe.09+harbor-0.4.0-windows-setup.exe.10+harbor-0.4.0-windows-setup.exe.11+harbor-0.4.0-windows-setup.exe.12+harbor-0.4.0-windows-setup.exe.13+harbor-0.4.0-windows-setup.exe.14 harbor-0.4.0-windows-setup.exe
```

Joined sizes:

- `harbor-0.4.0-linux.AppImage` — 212,552,938 bytes, 15 parts (last part 2,552,938 bytes), sha256 `6e372a45707e94a2721d8e607b2b1a5dee5c68cdce89fc69b2c779845fba8f04`
- `harbor-0.4.0-windows-setup.exe` — 204,441,337 bytes, 14 parts (last part 9,441,337 bytes), sha256 `1ef0a7a7a60742ef67a1d7d23d3ca1cd336e34d05d1fc75e8c8b951230b25e7c`

## Linux

```bash
./harbor-0.4.0-linux.AppImage
```

If FUSE is not available:

```bash
APPIMAGE_EXTRACT_AND_RUN=1 ./harbor-0.4.0-linux.AppImage
```

## Windows

`harbor-0.4.0-windows-setup.exe` is the NSIS installer. It uses the same app id as 0.3.0, so it upgrades in place and leaves `%USERPROFILE%\.harbor` alone. It includes a Windows Python 3.12 runtime, the Windows node-pty build, and the TypeScript, Pyright, JSON, HTML, and CSS language servers.

1. Run `harbor-0.4.0-windows-setup.exe`.
2. Start Harbor from the Start menu.
3. The first window offers local model downloads. Nothing is downloaded until you choose it.
4. If the local service is down, a banner says so. The log is `%APPDATA%\Harbor\logs`.

## Local models

Tests use `HARBOR_PROVIDER=fake`. For the 8 GB profile, pull these Ollama tags:

```bash
ollama pull qwen2.5-coder:7b
ollama pull qwen3:4b
ollama pull qwen3:0.6b
ollama pull nomic-embed-text
```

`deepseek-r1:7b` is the optional MIT reasoning model. Set `HARBOR_PROVIDER=ollama` and `HARBOR_EMBEDDER=ollama`. Harbor rejects a non-loopback engine URL unless `HARBOR_ALLOW_REMOTE=1`.

Cloud models stay off until you paste a key for Groq, OpenRouter, or SambaNova. Only free Apache-2.0 gpt-oss copies are offered. See `docs/licensing.md`.

## Source

`harbor-source.zip` is the git archive of the commit that contains this file, without `node_modules`, virtual environments, and build output. Its sha256 is in `SHA256SUMS.txt`.
