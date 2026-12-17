import { create } from "zustand";

export interface ProblemItem {
  relativePath: string;
  message: string;
  severity: "error" | "warning";
  line: number;
  source: string;
}

interface ProblemState {
  items: ProblemItem[];
  setMonaco: (items: ProblemItem[]) => void;
  setFrom: (source: string, items: ProblemItem[]) => void;
}

export const useProblemStore = create<ProblemState>((set) => ({
  items: [],
  setMonaco: (items) => set((state) => ({ items: [...state.items.filter((item) => item.source !== "monaco"), ...items] })),
  setFrom: (source, items) => set((state) => ({ items: [...state.items.filter((item) => item.source !== source), ...items] })),
}));
