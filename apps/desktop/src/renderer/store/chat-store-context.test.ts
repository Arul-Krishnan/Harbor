import { expect, test, beforeEach } from "vitest";
import { useChatStore } from "./chat-store";

beforeEach(() => {
  localStorage.clear();
  useChatStore.setState({ sessions: [], activeSessionId: null });
});

test("contextBreakdown and numCtx are stored on assistant messages", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "a1",
    role: "assistant",
    content: "hello",
    mode: "ask",
    createdAt: Date.now(),
  });
  useChatStore.getState().updateMessage(sessionId, "a1", {
    contextBreakdown: { system: 10, rules: 5, files: 20, history: 30, toolOutput: 3 },
    contextTotal: 68,
    numCtx: 32768,
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "a1");
  expect(msg?.contextBreakdown?.system).toBe(10);
  expect(msg?.contextTotal).toBe(68);
  expect(msg?.numCtx).toBe(32768);
});

test("compacted flag is stored on assistant messages", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "a2",
    role: "assistant",
    content: "[Conversation compacted]\nsummary",
    mode: "ask",
    createdAt: Date.now(),
    compacted: true,
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "a2");
  expect(msg?.compacted).toBe(true);
});

test("error messages starting with JSON are stored as-is (rendering hides them)", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "a3",
    role: "assistant",
    content: "",
    mode: "ask",
    createdAt: Date.now(),
    error: '{"code": "invalid_request", "message": "bad"}',
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "a3");
  expect(msg?.error).toBeTruthy();
  expect(msg?.error?.startsWith("{")).toBe(true);
});
