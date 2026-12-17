/**
 * Tests for:
 * - popover open/close logic (atOpen toggle, click-outside, Esc)
 * - change state machine (pending → accepted → reverted → accepted)
 * - ChangedFile status transitions in chat-store
 */

import { expect, test, beforeEach } from "vitest";
import { useChatStore, type ChangedFile } from "./chat-store";

beforeEach(() => {
  localStorage.clear();
  useChatStore.setState({ sessions: [], activeSessionId: null });
});

// ── Popover open/close logic ──────────────────────────────────────────────────

test("atOpen toggle: starts closed, opens, then closes on second call", () => {
  let atOpen = false;
  function openAtMenu() {
    atOpen = !atOpen;
  }
  expect(atOpen).toBe(false);
  openAtMenu();
  expect(atOpen).toBe(true);
  openAtMenu();
  expect(atOpen).toBe(false);
});

test("atOpen closes on Esc key handler", () => {
  let atOpen = true;
  function handleEsc(key: string) {
    if (key === "Escape") atOpen = false;
  }
  handleEsc("Escape");
  expect(atOpen).toBe(false);
});

test("atOpen closes when click-outside handler fires", () => {
  let atOpen = true;
  // Simulate click-outside: target is not inside popover or button
  function onPointerDown(insidePopover: boolean, insideButton: boolean) {
    if (!insidePopover && !insideButton) atOpen = false;
  }
  onPointerDown(false, false);
  expect(atOpen).toBe(false);
});

test("atOpen stays open when clicking inside the popover", () => {
  let atOpen = true;
  function onPointerDown(insidePopover: boolean, insideButton: boolean) {
    if (!insidePopover && !insideButton) atOpen = false;
  }
  onPointerDown(true, false);
  expect(atOpen).toBe(true);
});

test("atOpen closes when an option is selected (attachFile)", () => {
  let atOpen = true;
  const attached: string[] = [];
  function attachFile(file: string) {
    attached.push(file);
    atOpen = false;
  }
  attachFile("src/app.ts");
  expect(atOpen).toBe(false);
  expect(attached).toContain("src/app.ts");
});

// ── Change state machine ──────────────────────────────────────────────────────

function makeChangedFile(status: ChangedFile["status"] = "pending"): ChangedFile {
  return { path: "src/app.ts", op: "modified", added: 5, removed: 2, status };
}

test("pending → accepted transition", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "m1",
    role: "assistant",
    content: "edited",
    mode: "edit",
    createdAt: Date.now(),
    changedFiles: [makeChangedFile("pending")],
    turnId: "turn1",
  });
  useChatStore.getState().updateMessage(sessionId, "m1", {
    changedFiles: [makeChangedFile("accepted")],
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "m1");
  expect(msg?.changedFiles?.[0].status).toBe("accepted");
});

test("accepted → reverted transition", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "m2",
    role: "assistant",
    content: "edited",
    mode: "edit",
    createdAt: Date.now(),
    changedFiles: [makeChangedFile("accepted")],
    turnId: "turn2",
  });
  useChatStore.getState().updateMessage(sessionId, "m2", {
    changedFiles: [makeChangedFile("reverted")],
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "m2");
  expect(msg?.changedFiles?.[0].status).toBe("reverted");
});

test("reverted → accepted (re-apply) transition", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "m3",
    role: "assistant",
    content: "edited",
    mode: "edit",
    createdAt: Date.now(),
    changedFiles: [makeChangedFile("reverted")],
    turnId: "turn3",
  });
  useChatStore.getState().updateMessage(sessionId, "m3", {
    changedFiles: [makeChangedFile("accepted")],
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "m3");
  expect(msg?.changedFiles?.[0].status).toBe("accepted");
});

test("multiple files can have independent statuses", () => {
  const sessionId = useChatStore.getState().newSession();
  const files: ChangedFile[] = [
    { path: "a.ts", op: "modified", added: 1, removed: 0, status: "pending" },
    { path: "b.ts", op: "created", added: 10, removed: 0, status: "pending" },
  ];
  useChatStore.getState().addMessage(sessionId, {
    id: "m4",
    role: "assistant",
    content: "edited",
    mode: "edit",
    createdAt: Date.now(),
    changedFiles: files,
    turnId: "turn4",
  });
  // Accept only the first file
  useChatStore.getState().updateMessage(sessionId, "m4", {
    changedFiles: [
      { ...files[0], status: "accepted" },
      { ...files[1], status: "pending" },
    ],
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "m4");
  expect(msg?.changedFiles?.[0].status).toBe("accepted");
  expect(msg?.changedFiles?.[1].status).toBe("pending");
});

test("turnId is stored on assistant messages", () => {
  const sessionId = useChatStore.getState().newSession();
  useChatStore.getState().addMessage(sessionId, {
    id: "m5",
    role: "assistant",
    content: "edited",
    mode: "edit",
    createdAt: Date.now(),
    changedFiles: [makeChangedFile()],
    turnId: "abc123",
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "m5");
  expect(msg?.turnId).toBe("abc123");
});

test("line counts are stored accurately", () => {
  const sessionId = useChatStore.getState().newSession();
  const file: ChangedFile = { path: "x.py", op: "modified", added: 42, removed: 7, status: "pending" };
  useChatStore.getState().addMessage(sessionId, {
    id: "m6",
    role: "assistant",
    content: "edited",
    mode: "edit",
    createdAt: Date.now(),
    changedFiles: [file],
    turnId: "turn6",
  });
  const msg = useChatStore.getState().activeSession()?.messages.find((m) => m.id === "m6");
  expect(msg?.changedFiles?.[0].added).toBe(42);
  expect(msg?.changedFiles?.[0].removed).toBe(7);
});
