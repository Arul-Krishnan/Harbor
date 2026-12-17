import type { ConnectionStatus, HealthResponse, MetaResponse } from "@harbor/contracts";
import { create } from "zustand";

export interface OutputLine {
  id: number;
  level: "info" | "error";
  message: string;
  at: string;
}

interface ConnectionState {
  status: ConnectionStatus;
  health: HealthResponse | null;
  meta: MetaResponse | null;
  lines: OutputLine[];
  projectsEpoch: number;
  setStatus: (status: ConnectionStatus) => void;
  setHealth: (health: HealthResponse | null) => void;
  setMeta: (meta: MetaResponse | null) => void;
  push: (level: OutputLine["level"], message: string) => void;
  bumpProjects: () => void;
}

let nextLine = 1;

export const useConnectionStore = create<ConnectionState>((set) => ({
  status: { state: "connecting" },
  health: null,
  meta: null,
  lines: [],
  projectsEpoch: 0,
  setStatus: (status) => set({ status }),
  setHealth: (health) => set({ health }),
  setMeta: (meta) => set({ meta }),
  push: (level, message) =>
    set((state) => ({
      lines: [
        ...state.lines,
        { id: nextLine++, level, message, at: new Date().toISOString() },
      ].slice(-200),
    })),
  bumpProjects: () => set((state) => ({ projectsEpoch: state.projectsEpoch + 1 })),
}));
