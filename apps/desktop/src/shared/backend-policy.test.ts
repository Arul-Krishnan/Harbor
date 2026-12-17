import { expect, test } from "vitest";
import { assertApiPath, assertLoopbackBackendUrl, resolveBackendUrl, toWebSocketUrl } from "./backend-policy";

test("allows only loopback http services", () => {
  expect(assertLoopbackBackendUrl("http://127.0.0.1:8765").hostname).toBe("127.0.0.1");
  expect(() => assertLoopbackBackendUrl("http://example.com")).toThrow(/this computer/);
  expect(() => assertLoopbackBackendUrl("ftp://127.0.0.1")).toThrow(/http/);
});

test("rejects api paths that leave the local contract", () => {
  expect(() => assertApiPath("/api/v1/projects")).not.toThrow();
  expect(() => assertApiPath("/api/v1/../secret")).toThrow();
  expect(() => assertApiPath("https://example.com")).toThrow();
});

test("builds a loopback websocket url", () => {
  expect(toWebSocketUrl("http://127.0.0.1:8765/ignored")).toBe("ws://127.0.0.1:8765/api/v1/events");
});

test("defaults the local service url from the port", () => {
  expect(resolveBackendUrl({})).toBe("http://127.0.0.1:8765");
  expect(resolveBackendUrl({ HARBOR_PORT: "18765" })).toBe("http://127.0.0.1:18765");
  expect(resolveBackendUrl({ HARBOR_BACKEND_URL: "http://127.0.0.1:9", HARBOR_PORT: "18765" })).toBe(
    "http://127.0.0.1:9",
  );
});
