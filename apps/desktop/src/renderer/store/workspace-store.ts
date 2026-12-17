import type { DirectoryEntry, FsEvent, ProjectSession } from "@harbor/contracts";
import { create } from "zustand";
import { getDesktop } from "../desktop/bridge";
import { parentPath } from "../lib/tree";

export interface ListingState {
  entries: DirectoryEntry[];
  truncated: boolean;
  loading: boolean;
  error: string | null;
}

export interface Notice {
  tone: "warning" | "info";
  message: string;
}

interface WorkspaceState {
  session: ProjectSession | null;
  persisted: boolean;
  notice: Notice | null;
  listings: Record<string, ListingState>;
  expanded: string[];
  selected: string | null;
  generations: Record<string, number>;
  attach: (session: ProjectSession, persisted: boolean) => void;
  setNotice: (notice: Notice | null) => void;
  clear: () => Promise<void>;
  load: (relativePath: string) => Promise<void>;
  toggle: (relativePath: string) => Promise<void>;
  select: (relativePath: string) => void;
  handleFs: (event: FsEvent) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  session: null,
  persisted: false,
  notice: null,
  listings: {},
  expanded: [],
  selected: null,
  generations: {},
  attach: (session, persisted) =>
    set({
      session,
      persisted,
      notice: null,
      listings: {},
      expanded: [],
      selected: null,
      generations: {},
    }),
  setNotice: (notice) => set({ notice }),
  clear: async () => {
    const session = get().session;
    set({ session: null, persisted: false, notice: null, listings: {}, expanded: [], selected: null, generations: {} });
    if (session) {
      await getDesktop().closeProject(session.rootId);
    }
  },
  load: async (relativePath) => {
    const session = get().session;
    if (!session) return;
    const generation = (get().generations[relativePath] ?? 0) + 1;
    set((state) => ({
      generations: { ...state.generations, [relativePath]: generation },
      listings: {
        ...state.listings,
        [relativePath]: {
          entries: state.listings[relativePath]?.entries ?? [],
          truncated: state.listings[relativePath]?.truncated ?? false,
          loading: true,
          error: null,
        },
      },
    }));
    try {
      const listing = await getDesktop().listDirectory(session.rootId, relativePath);
      if (get().session?.rootId !== session.rootId || get().generations[relativePath] !== generation) {
        return;
      }
      set((state) => ({
        listings: {
          ...state.listings,
          [relativePath]: {
            entries: listing.entries,
            truncated: listing.truncated,
            loading: false,
            error: null,
          },
        },
      }));
    } catch (error) {
      if (get().session?.rootId !== session.rootId || get().generations[relativePath] !== generation) {
        return;
      }
      set((state) => ({
        listings: {
          ...state.listings,
          [relativePath]: {
            entries: [],
            truncated: false,
            loading: false,
            error: error instanceof Error ? error.message : "That folder could not be read.",
          },
        },
      }));
    }
  },
  toggle: async (relativePath) => {
    const expanded = new Set(get().expanded);
    if (expanded.has(relativePath)) {
      expanded.delete(relativePath);
      set({ expanded: [...expanded] });
      return;
    }
    expanded.add(relativePath);
    set({ expanded: [...expanded] });
    if (!get().listings[relativePath]) {
      await get().load(relativePath);
    }
  },
  select: (selected) => set({ selected }),
  handleFs: (event) => {
    if (!event.relativePath || get().session?.rootId !== event.rootId) return;
    if (event.type !== "created" && event.type !== "deleted" && event.type !== "changed") return;
    const parent = parentPath(event.relativePath);
    if (!get().listings[parent]) return;
    void get().load(parent);
  },
}));
