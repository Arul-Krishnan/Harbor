import { create } from "zustand";

export type ChatMode = "ask" | "edit" | "agent" | "plan" | "review";
export type AgentStage = "classify" | "understand" | "gather" | "clarify" | "plan" | "act" | "verify" | "report" | "remember" | "done";

export interface AgentPlanStep {
  id: string;
  text: string;
  status: "pending" | "running" | "done" | "failed" | "unverified" | "skipped" | "denied" | "not_executed";
  error?: string;
  mergeNote?: string;
  toolCallCount?: number;  // FIX B: 0 = not executed
}

export interface AgentToolCall {
  name: string;
  args: Record<string, unknown>;
  result?: string;
  error?: string | null;
}

export interface AgentRun {
  runId: string;
  stage: AgentStage;
  stageOutputs: Record<string, string>;
  stageDurationsMs: Record<string, number>;
  stageErrors: Record<string, { errorType: string; message: string; fix: string }>;
  plan: AgentPlanStep[];
  toolCalls: AgentToolCall[];
  changedFiles: ChangedFile[];
  summary: string;
  answer: string;
  verifyPassed: boolean | null;
  verifySkipped: boolean;
  nextSteps: string[];
  unfinished: string[];
  clarifyQuestion: string | null;
  clarifyOptions: string[];
  approvalRequest: { tool: string; args: Record<string, unknown>; step: string } | null;
  error: string | null;
  stopped: boolean;
  promptTokens: number;
  completionTokens: number;
}

export interface ChangedFile {
  path: string;
  op: "modified" | "created" | "deleted" | "renamed";
  added: number;
  removed: number;
  status: "pending" | "accepted" | "reverted";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode: ChatMode;
  status?: string;
  modelId?: string;
  steps?: string[];
  diff?: string;
  pending?: Array<{ path: string; text: string }>;
  thinking?: boolean;
  exploredFiles?: string[];
  error?: string;
  createdAt: number;
  stopped?: boolean;
  contextBreakdown?: Record<string, number>;
  contextTotal?: number;
  numCtx?: number;
  compacted?: boolean;
  changedFiles?: ChangedFile[];
  turnId?: string;
  agentRun?: AgentRun;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  rootPath?: string;  // project root — sessions are scoped per project
}

interface ChatStore {
  sessions: ChatSession[];
  activeSessionId: string | null;
  activeBotId: string | null;
  setActiveBotId: (id: string | null) => void;
  chatPanelOpen: boolean;
  setChatPanelOpen: (open: boolean) => void;
  newSession: (rootPath?: string) => string;
  setActiveSession: (id: string) => void;
  deleteSession: (id: string) => void;
  renameSession: (id: string, title: string) => void;
  deleteMessage: (sessionId: string, messageId: string) => void;
  clearAllSessions: () => void;
  addMessage: (sessionId: string, message: ChatMessage) => void;
  updateMessage: (sessionId: string, messageId: string, patch: Partial<ChatMessage>) => void;
  activeSession: () => ChatSession | null;
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10);
}

const STORAGE_KEY = "harbor-chat-sessions";

function loadSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatSession[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSessions(sessions: ChatSession[]): void {
  // Keep last 100 sessions, trim messages to last 200 per session
  const trimmed = sessions.slice(-100).map((s) => ({
    ...s,
    messages: s.messages.slice(-200),
  }));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // storage full – drop oldest
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed.slice(-20)));
    } catch {
      /* ignore */
    }
  }
}

const initialSessions = loadSessions();

export const useChatStore = create<ChatStore>((set, get) => ({
  sessions: initialSessions,
  activeSessionId: initialSessions[initialSessions.length - 1]?.id ?? null,
  activeBotId: null,
  setActiveBotId: (activeBotId) => set({ activeBotId }),
  chatPanelOpen: false,
  setChatPanelOpen: (open) => set({ chatPanelOpen: open }),
  newSession: (rootPath?: string) => {
    const id = makeId();
    const session: ChatSession = {
      id,
      title: "New chat",
      messages: [],
      createdAt: Date.now(),
      rootPath,
    };
    set((state) => {
      const sessions = [...state.sessions, session];
      saveSessions(sessions);
      return { sessions, activeSessionId: id };
    });
    return id;
  },
  setActiveSession: (id) => set({ activeSessionId: id }),
  deleteSession: (id) => {
    set((state) => {
      const sessions = state.sessions.filter((s) => s.id !== id);
      saveSessions(sessions);
      const activeSessionId =
        state.activeSessionId === id
          ? (sessions[sessions.length - 1]?.id ?? null)
          : state.activeSessionId;
      return { sessions, activeSessionId };
    });
  },
  renameSession: (id, title) => {
    set((state) => {
      const sessions = state.sessions.map((s) => s.id === id ? { ...s, title } : s);
      saveSessions(sessions);
      return { sessions };
    });
  },
  deleteMessage: (sessionId, messageId) => {
    set((state) => {
      const sessions = state.sessions.map((s) => {
        if (s.id !== sessionId) return s;
        return { ...s, messages: s.messages.filter((m) => m.id !== messageId) };
      });
      saveSessions(sessions);
      return { sessions };
    });
  },
  clearAllSessions: () => {
    const cleared: ChatSession[] = [];
    saveSessions(cleared);
    set({ sessions: cleared, activeSessionId: null });
  },
  addMessage: (sessionId, message) => {
    set((state) => {
      const sessions = state.sessions.map((s) => {
        if (s.id !== sessionId) return s;
        const messages = [...s.messages, message];
        const title =
          s.title === "New chat" && message.role === "user"
            ? message.content.slice(0, 40)
            : s.title;
        return { ...s, messages, title };
      });
      saveSessions(sessions);
      return { sessions };
    });
  },
  updateMessage: (sessionId, messageId, patch) => {
    set((state) => {
      const sessions = state.sessions.map((s) => {
        if (s.id !== sessionId) return s;
        const messages = s.messages.map((m) =>
          m.id === messageId ? { ...m, ...patch } : m,
        );
        return { ...s, messages };
      });
      saveSessions(sessions);
      return { sessions };
    });
  },
  activeSession: () => {
    const { sessions, activeSessionId } = get();
    return sessions.find((s) => s.id === activeSessionId) ?? null;
  },
}));
