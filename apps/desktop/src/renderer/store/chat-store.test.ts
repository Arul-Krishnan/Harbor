import { expect, test, beforeEach } from "vitest";
import { useChatStore } from "./chat-store";

beforeEach(() => {
  localStorage.clear();
  useChatStore.setState({ sessions: [], activeSessionId: null });
});

test("newSession creates a session and sets it active", () => {
  const id = useChatStore.getState().newSession();
  expect(useChatStore.getState().activeSessionId).toBe(id);
  expect(useChatStore.getState().sessions).toHaveLength(1);
});

test("deleteSession removes the session and updates activeSessionId", () => {
  const id1 = useChatStore.getState().newSession();
  const id2 = useChatStore.getState().newSession();
  useChatStore.getState().deleteSession(id2);
  expect(useChatStore.getState().sessions.map((s) => s.id)).not.toContain(id2);
  expect(useChatStore.getState().activeSessionId).toBe(id1);
});

test("renameSession updates the title", () => {
  const id = useChatStore.getState().newSession();
  useChatStore.getState().renameSession(id, "My renamed chat");
  const session = useChatStore.getState().sessions.find((s) => s.id === id);
  expect(session?.title).toBe("My renamed chat");
});

test("deleteMessage removes a single message", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "msg1",
    role: "user",
    content: "hello",
    mode: "ask",
    createdAt: Date.now(),
  });
  useChatStore.getState().addMessage(sessionId, {
    id: "msg2",
    role: "assistant",
    content: "world",
    mode: "ask",
    createdAt: Date.now(),
  });
  useChatStore.getState().deleteMessage(sessionId, "msg1");
  const session = useChatStore.getState().activeSession();
  expect(session?.messages.map((m) => m.id)).toEqual(["msg2"]);
});

test("clearAllSessions removes all sessions", () => {
  useChatStore.getState().newSession();
  useChatStore.getState().newSession();
  useChatStore.getState().clearAllSessions();
  expect(useChatStore.getState().sessions).toHaveLength(0);
  expect(useChatStore.getState().activeSessionId).toBeNull();
});

test("updateMessage can mark a message as stopped", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "a1",
    role: "assistant",
    content: "partial",
    mode: "ask",
    thinking: true,
    createdAt: Date.now(),
  });
  useChatStore.getState().updateMessage(sessionId, "a1", { thinking: false, stopped: true });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "a1");
  expect(msg?.stopped).toBe(true);
  expect(msg?.thinking).toBe(false);
});
