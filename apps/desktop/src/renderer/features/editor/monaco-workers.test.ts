import { expect, test } from "vitest";
import { editorModelUri, workerBootstrap, workerModuleUrl } from "./monaco-workers";

test("moves Monaco workers out of the asar archive", () => {
  const packed = "file:///C:/Program%20Files/Harbor/resources/app.asar/out/renderer/assets/editor.worker.js";
  expect(workerModuleUrl(packed)).toBe(
    "file:///C:/Program%20Files/Harbor/resources/app.asar.unpacked/out/renderer/assets/editor.worker.js",
  );
  expect(workerModuleUrl("http://127.0.0.1:5197/assets/editor.worker.js")).toContain("editor.worker.js");
});

test("boots a module worker from a blob script", () => {
  expect(workerBootstrap("file:///tmp/editor.worker.js")).toBe('import "file:///tmp/editor.worker.js";\n');
});

test("encodes editor model paths so Windows names stay valid URIs", () => {
  expect(editorModelUri("src/app.ts")).toBe("inmemory://harbor/src/app.ts");
  expect(editorModelUri("notes #1.ts")).toBe("inmemory://harbor/notes%20%231.ts");
});
