import { create } from "zustand";
import { persist } from "zustand/middleware";

type ChatMode = "ask" | "edit" | "agent" | "review" | "plan";

const DEFAULT_BY_MODE: Record<ChatMode, string> = {
  ask: "",
  edit: "",
  agent: "",
  review: "",
  plan: "",
};

interface ModelChoiceState {
  byMode: Record<ChatMode, string>;
  setModel: (mode: ChatMode, modelId: string) => void;
}

/** Safely merge persisted byMode — handles null, missing keys, and old schemas. */
function mergeByMode(stored: unknown): Record<ChatMode, string> {
  if (!stored || typeof stored !== "object") return { ...DEFAULT_BY_MODE };
  const s = stored as Partial<Record<ChatMode, unknown>>;
  return {
    ask: typeof s.ask === "string" ? s.ask : "",
    edit: typeof s.edit === "string" ? s.edit : "",
    agent: typeof s.agent === "string" ? s.agent : "",
    review: typeof s.review === "string" ? s.review : "",
    plan: typeof s.plan === "string" ? s.plan : "",
  };
}

export const useModelChoice = create<ModelChoiceState>()(
  persist(
    (set) => ({
      byMode: { ...DEFAULT_BY_MODE },
      setModel: (mode, modelId) =>
        set((state) => ({ byMode: { ...state.byMode, [mode]: modelId } })),
    }),
    {
      name: "harbor-model-choice",
      merge: (persisted, current) => {
        const p = persisted as { byMode?: unknown } | null | undefined;
        return {
          ...current,
          byMode: mergeByMode(p?.byMode),
        };
      },
    },
  ),
);
