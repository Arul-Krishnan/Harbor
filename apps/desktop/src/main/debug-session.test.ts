import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DebugSession, toggleBreakpoint } from "./debug-session";

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = path.resolve(here, "../../../../samples/debug-notes");
const python = process.platform === "win32"
  ? path.resolve(here, "../../../backend/.venv/Scripts/python.exe")
  : path.resolve(here, "../../../backend/.venv/bin/python");

describe("debug session", () => {
  it("toggles a gutter breakpoint", () => {
    const once = toggleBreakpoint([], { path: "app.py", line: 3 });
    expect(toggleBreakpoint(once, { path: "app.py", line: 3 })).toEqual([]);
  });

  it("stops in Python and reads the local total", async () => {
    const session = new DebugSession();
    try {
      let snapshot = await session.start({
        root: sample,
        type: "python",
        program: "app.py",
        python,
        breakpoints: [{ path: "app.py", line: 3 }],
      });
      for (let attempt = 0; attempt < 4 && !snapshot.variables.some((item) => item.name === "total"); attempt += 1) {
        snapshot = await session.action("continue");
      }
      expect(snapshot.status).toBe("stopped");
      expect(snapshot.variables.some((item) => item.name === "total" && item.value.includes("3"))).toBe(true);
      snapshot = await session.action("next");
      expect(["stopped", "exited", "running"]).toContain(snapshot.status);
    } finally {
      session.stop();
    }
  }, 30000);

  it("stops in Node and reads the local total", async () => {
    const session = new DebugSession();
    try {
      const snapshot = await session.start({
        root: sample,
        type: "node",
        program: "app.js",
        breakpoints: [{ path: "app.js", line: 3 }],
      });
      expect(snapshot.status).toBe("stopped");
      expect(snapshot.variables.some((item) => item.name === "total" && String(item.value).includes("3"))).toBe(true);
      session.setWatches(["total"]);
      const watched = await session.action("stepOut");
      expect(watched.watch[0]?.expression).toBe("total");
    } finally {
      session.stop();
    }
  }, 30000);
});
