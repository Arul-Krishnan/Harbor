# Editor, zoom, and workbench

Review date: 2026-11-26. Harbor 0.3.0.

## Root cause of the blank editor

Opening a file loaded its text into Monaco, and `.view-lines` contained that text, but the editor host was about 5 pixels tall. The workbench outlet was not a flex column, so the editor's `flex-1` region never received the leftover height, and the Monaco node was `height: 100%` of that collapsed box. The window looked empty and could not be used. This reproduced in the Linux Electron build, not only on Windows. The installed Windows app uses the same renderer, so this is the defect reported after installing 0.2.0.

Two packaged-Windows failures were fixed in the same pass because they would still break viewing or editing after the layout fix:

- Monaco's workers were inside `app.asar`. Chromium cannot start a worker from an asar path under `file://`. The workers are now bundled, listed in `asarUnpack`, and started from a blob module that imports the `app.asar.unpacked` URL. The 0.3.0 Windows unpack contains `editor.worker-*.js` and the language workers under `resources/app.asar.unpacked/out/renderer/assets/`.
- Relative paths with backslashes were rejected. `src\main.ts` is now accepted and normalized to `src/main.ts`. Drive letters and UNC paths stay rejected. File open and save failures set a visible notice. A read-only or blocked folder says so. CRLF is kept. If the local service is down, a banner says files on this computer can still open. Windows logs go to `%APPDATA%\Harbor\logs`.

## What changed

- View > Appearance zoom in, out, and reset (`Ctrl+=`, `Ctrl+-`, `Ctrl+0`), plus Ctrl+mouse wheel, through `webContents.setZoomFactor`. The factor is stored in user `settings.json`. The status bar shows the percent.
- Editor font size, font family, line height, tab size, insert spaces, word wrap, minimap, line numbers, render whitespace, cursor style, auto save, format on save, bracket pair colorization, and sticky scroll. User `settings.json` and, when that scope is selected, workspace `.harbor/settings.json`.
- Menu bar: File, Edit, Selection, View, Go, Run, Terminal, Help, with the usual accelerators. Command palette (`Ctrl+Shift+P`), Quick Open (`Ctrl+P`), Go to Line, Go to Symbol.
- Find and replace in the file, and search across files with match case, whole word, and regex. Replace all uses those flags.
- Multi-cursor, column selection, move and copy line, comment toggle, and format document go through Monaco's actions.
- Split right and split down. The second pane shows the same file. Tabs can be pinned, and an unpinned preview tab is replaced by the next opened file. Close others and close all skip pinned tabs.
- Breadcrumbs, an outline list, and the minimap setting. Problems remain the Monaco marker panel.
- Explorer: new file, new folder, rename, delete with confirm, copy path, reveal in the file manager, and drag onto a folder with a confirm.
- Zen mode, full screen, sidebar, panel, and activity bar. Dark, light, high contrast, and high contrast light. File icons are colored by extension.
- Welcome page, recent folders, and the unsaved-changes prompt were already present and still work. Auto save after a short delay is a setting.

## What was exercised

`pnpm check` passed: ESLint, TypeScript, 15 renderer Vitest tests, 35 main-process Vitest tests, 62 pytest tests, the Electron build, and 13 Playwright Electron tests (2 real-model tests skipped unless `HARBOR_REAL_MODELS=1`).

The editor test opens `src/main.ts`, checks the host is taller than 180 pixels, types a line, switches to the light theme, zooms to 110%, splits the editor, and opens settings and the shortcut editor.

The 0.3.0 AppImage was started with `APPIMAGE_EXTRACT_AND_RUN=1`. The log says `Harbor desktop ready` and `GET /api/v1/health` returned 200, `"database":"ok"`.

## Screenshots

- Editor open and edited: `run13-01-editor.png`
- Zoom at 110%: `run13-02-zoom.png`
- Split editor: `run13-03-split.png`
- Settings, including font size and user/workspace scope: `run13-04-settings.png`
- Command palette zoom commands: `run13-05-commands.png`
- Keyboard shortcuts: `run13-06-shortcuts.png`
- Menu bar on the packaged AppImage welcome page: `run13-07-menu.png`

## Wine

`wine harbor-0.2.0-windows-setup.exe /S` exits 2 because the installer runs `Get-CimInstance` and Wine's PowerShell stub fails. `harbor.exe` then hits `0x80000003` under Wine. The same installer was installed on real Windows, so those checks were not changed.

## Remaining gaps

This is not a complete VS Code. There is no extension marketplace, no notebooks, no multi-root workspace, and no unlimited editor groups. The extra split pane is read-only. Outline and Go to Symbol use a line pattern, not a full language service for every language. The shortcut editor rebinds the main commands (save, Quick Open, command palette, comment, split), not every command with when-clauses. File icons are colors by extension. Problems are Monaco markers. The API health version is still `0.1.0`.

## Release files

Joined files, then split into parts of at most 15,000,000 bytes:

| File | Bytes | sha256 |
| --- | --- | --- |
| harbor-0.3.0-linux.AppImage | 193,337,456 | `3eef91aedc9411994ec2d1521bf4a5d5528394c359afd41181678e82fab71523` |
| harbor-0.3.0-windows-setup.exe | 189,657,971 | `2c6c1e4903865fee7dd5a72390231130a04ac473a9ec0f23c1e205338a5fdac4` |

Each installer is 13 parts. The AppImage's last part is 13,337,456 bytes. The setup's last part is 9,657,971 bytes. `harbor-source.zip` is the git archive of this commit. Its sha256 is in `SHA256SUMS.txt` next to the parts.

## Counts

| | |
| --- | --- |
| Renderer unit tests | 15 passed |
| Main-process unit tests | 35 passed |
| API tests | 62 passed |
| Electron end-to-end | 13 passed, 2 skipped |
| Open high | 0 |
