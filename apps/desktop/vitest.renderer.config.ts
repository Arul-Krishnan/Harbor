import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": resolve("src/renderer") },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/renderer/test/setup.ts"],
    include: ["src/renderer/**/*.test.ts", "src/renderer/**/*.test.tsx"],
  },
});
