import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { bundledLanguageServers, describeSupport, LanguageHost } from "./language-host";

test("uses the built-in service for TypeScript and says when nothing is configured", () => {
  expect(describeSupport("src/main.ts", []).mode).toBe("builtin");
  const python = describeSupport("app.py", []);
  expect(python.mode).toBe("none");
  expect(python.detail).toContain("No language server is configured");
});

test("bundles TypeScript, Python, JSON, HTML, and CSS language servers", () => {
  const servers = bundledLanguageServers();
  const extensions = servers.flatMap((server) => server.extensions);
  expect(extensions).toEqual(expect.arrayContaining([".ts", ".py", ".json", ".html", ".css"]));
  expect(describeSupport("src/main.ts", servers).mode).toBe("server");
  expect(describeSupport("app.py", servers).detail).not.toContain("No language server");
});

test("the bundled TypeScript server reports a type error", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-ts-"));
  const data = mkdtempSync(path.join(tmpdir(), "harbor-ts-data-"));
  writeFileSync(path.join(root, "tsconfig.json"), '{"compilerOptions":{"strict":true}}\n');
  writeFileSync(path.join(root, "bad.ts"), "const value: string = 1;\n");
  const host = new LanguageHost(data);
  try {
    const items = await host.diagnostics(root, "bad.ts", "const value: string = 1;\n");
    expect(items.some((item) => item.severity === "error")).toBe(true);
  } finally {
    host.stopAll();
  }
}, 30_000);

test("formats through a configured language server", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-lsp-"));
  const data = mkdtempSync(path.join(tmpdir(), "harbor-lsp-data-"));
  const server = path.join(data, "server.mjs");
  writeFileSync(server, SERVER);
  writeFileSync(
    path.join(data, "language-servers.json"),
    JSON.stringify({ servers: [{ extensions: [".py"], command: process.execPath, args: [server] }] }),
  );
  const host = new LanguageHost(data);
  try {
    const formatted = await host.format(root, "app.py", "value=1\n");
    expect(formatted.text).toBe("value = 1\n");
  } finally {
    host.stopAll();
  }
});

const SERVER = `
import { createRequire } from "node:module";
const bufs = [];
process.stdin.on("data", (chunk) => {
  bufs.push(chunk);
  let buffer = Buffer.concat(bufs);
  bufs.length = 0;
  while (true) {
    const headerEnd = buffer.indexOf("\\r\\n\\r\\n");
    if (headerEnd < 0) { bufs.push(buffer); return; }
    const header = buffer.subarray(0, headerEnd).toString("utf8");
    const match = /Content-Length: (\\d+)/i.exec(header);
    if (!match) return;
    const length = Number(match[1]);
    const start = headerEnd + 4;
    if (buffer.length < start + length) { bufs.push(buffer); return; }
    const message = JSON.parse(buffer.subarray(start, start + length).toString("utf8"));
    buffer = buffer.subarray(start + length);
    if (message.id === undefined) continue;
    const result = message.method === "textDocument/formatting"
      ? [{ range: { start: { line: 0, character: 5 }, end: { line: 0, character: 6 } }, newText: " = " }]
      : { capabilities: {} };
    const json = JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
    process.stdout.write(\`Content-Length: \${Buffer.byteLength(json)}\\r\\n\\r\\n\${json}\`);
  }
});
`;
