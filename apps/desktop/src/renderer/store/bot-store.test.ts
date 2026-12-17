import { expect, test, beforeEach, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { installDesktopMock } from "../test/setup";
import type { HarborApi } from "@harbor/contracts";

// Reset module-level cache between tests
beforeEach(async () => {
  // Re-import to reset module state
  vi.resetModules();
});

// ── Response shape parsing ────────────────────────────────────────────────────

test("loadBots returns empty list when r.ok is false", async () => {
  const api = installDesktopMock();
  (api as { backendRequest: HarborApi["backendRequest"] }).backendRequest = async () => ({
    ok: false,
    status: 401,
    body: { error: { code: "unauthorized", message: "Unauthorized" } },
  });
  const { loadBots } = await import("./bot-store");
  const result = await loadBots();
  expect(result.bots).toEqual([]);
  expect(result.errors).toEqual([]);
});

test("loadBots parses {bots, errors} shape correctly", async () => {
  const api = installDesktopMock();
  const fakeBots = [
    {
      id: "coder", name: "Coder", icon: "💻", description: "", role: "assistant",
      systemPrompt: "", modelChain: { primary: "", fallbacks: [] },
      temperature: 0.2, contextSize: 0, allowedTools: [], mcpServers: [],
      rules: [], skills: [], knowledgePaths: [], memoryEnabled: true,
      approvalPolicy: { autonomy: "ask", maxSteps: 20, maxCostUsd: 1, maxTimeSeconds: 300, requireApprovalForWrites: true },
      builtin: true, scope: "global", tags: [],
    },
  ];
  (api as { backendRequest: HarborApi["backendRequest"] }).backendRequest = async () => ({
    ok: true,
    status: 200,
    body: { bots: fakeBots, errors: [] },
  });
  const { loadBots } = await import("./bot-store");
  const result = await loadBots();
  expect(result.bots).toHaveLength(1);
  expect(result.bots[0].id).toBe("coder");
  expect(result.errors).toEqual([]);
});

test("loadBots surfaces errors array from response", async () => {
  const api = installDesktopMock();
  (api as { backendRequest: HarborApi["backendRequest"] }).backendRequest = async () => ({
    ok: true,
    status: 200,
    body: {
      bots: [],
      errors: [{ invalid: true, source: "broken.yaml", error: "parse error" }],
    },
  });
  const { loadBots } = await import("./bot-store");
  const result = await loadBots();
  expect(result.errors).toHaveLength(1);
  expect(result.errors[0].source).toBe("broken.yaml");
});

test("loadBots handles missing bots key with empty array fallback", async () => {
  const api = installDesktopMock();
  (api as { backendRequest: HarborApi["backendRequest"] }).backendRequest = async () => ({
    ok: true,
    status: 200,
    body: {},
  });
  const { loadBots } = await import("./bot-store");
  const result = await loadBots();
  expect(result.bots).toEqual([]);
  expect(result.errors).toEqual([]);
});

// ── Store invalidation after create ──────────────────────────────────────────

test("invalidateBots triggers a reload", async () => {
  const api = installDesktopMock();
  let callCount = 0;
  (api as { backendRequest: HarborApi["backendRequest"] }).backendRequest = async () => {
    callCount++;
    return { ok: true, status: 200, body: { bots: [], errors: [] } };
  };
  const { loadBots, invalidateBots } = await import("./bot-store");
  await loadBots();
  const before = callCount;
  invalidateBots();
  // Give the async call a tick to fire
  await new Promise((r) => setTimeout(r, 10));
  expect(callCount).toBeGreaterThan(before);
});

// ── BotsView empty state ──────────────────────────────────────────────────────

test("BotsView shows empty state only when bots list is truly empty", async () => {
  const api = installDesktopMock();
  (api as { backendRequest: HarborApi["backendRequest"] }).backendRequest = async () => ({
    ok: true,
    status: 200,
    body: { bots: [], errors: [] },
  });

  const React = await import("react");
  const { BotsView } = await import("../features/bots/BotsView");
  const { render: rtlRender, screen: rtlScreen } = await import("@testing-library/react");

  rtlRender(React.createElement(BotsView));
  await waitFor(() => {
    expect(rtlScreen.getByText(/No bots yet/i)).toBeInTheDocument();
  });
});

test("BotsView does NOT show empty state when bots are present", async () => {
  const api = installDesktopMock();
  const fakeBots = [
    {
      id: "coder", name: "Coder", icon: "💻", description: "desc", role: "assistant",
      systemPrompt: "", modelChain: { primary: "", fallbacks: [] },
      temperature: 0.2, contextSize: 0, allowedTools: [], mcpServers: [],
      rules: [], skills: [], knowledgePaths: [], memoryEnabled: true,
      approvalPolicy: { autonomy: "ask", maxSteps: 20, maxCostUsd: 1, maxTimeSeconds: 300, requireApprovalForWrites: true },
      builtin: true, scope: "global", tags: [],
    },
  ];
  (api as { backendRequest: HarborApi["backendRequest"] }).backendRequest = async () => ({
    ok: true,
    status: 200,
    body: { bots: fakeBots, errors: [] },
  });

  const React = await import("react");
  const { BotsView } = await import("../features/bots/BotsView");
  const { render: rtlRender, screen: rtlScreen } = await import("@testing-library/react");

  rtlRender(React.createElement(BotsView));
  await waitFor(() => {
    expect(rtlScreen.getByText("Coder")).toBeInTheDocument();
  });
  expect(rtlScreen.queryByText(/No bots yet/i)).not.toBeInTheDocument();
});
