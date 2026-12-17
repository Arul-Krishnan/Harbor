import { create } from "zustand";
import type { DebugBreakpoint, DebugSnapshot } from "@harbor/contracts";

interface DebugState {
  breakpoints: DebugBreakpoint[];
  snapshot: DebugSnapshot | null;
  toggle: (path: string, line: number) => void;
  setSnapshot: (snapshot: DebugSnapshot) => void;
}

export const useDebugStore = create<DebugState>((set) => ({
  breakpoints: [],
  snapshot: null,
  toggle: (path, line) =>
    set((state) => {
      const exists = state.breakpoints.some((item) => item.path === path && item.line === line);
      return {
        breakpoints: exists
          ? state.breakpoints.filter((item) => !(item.path === path && item.line === line))
          : [...state.breakpoints, { path, line }],
      };
    }),
  setSnapshot: (snapshot) => set({ snapshot }),
}));
