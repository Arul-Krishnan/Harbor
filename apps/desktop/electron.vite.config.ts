import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// Only these packages stay external (native addons or large LSP trees unpacked
// from the asar). Everything else is bundled into out/main/index.js.
const EXTERNAL_MAIN = [
  "node-pty",
  "pyright",
  "typescript-language-server",
  "typescript",
  "vscode-langservers-extracted",
  // Electron built-ins always external
  "electron",
];

export default defineConfig({
  main: {
    build: {
      sourcemap: true,
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve("src/main/index.ts") },
        external: EXTERNAL_MAIN,
      },
    },
  },
  preload: {
    build: {
      sourcemap: true,
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve("src/preload/index.ts") },
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        "@": resolve("src/renderer"),
        "monaco-editor-css": resolve("node_modules/monaco-editor/min/vs/editor/editor.main.css"),
      },
    },
    plugins: [react(), tailwindcss()],
    server: {
      host: "127.0.0.1",
      port: 5197,
      strictPort: true,
    },
  },
});
