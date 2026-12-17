import type { DirectoryEntry } from "@harbor/contracts";

export interface ListingSnapshot {
  entries: DirectoryEntry[];
  loading: boolean;
}

export interface FlatNode {
  entry: DirectoryEntry;
  depth: number;
  expanded: boolean;
  loading: boolean;
}

export function flattenTree(
  listings: Record<string, ListingSnapshot | undefined>,
  expanded: ReadonlySet<string>,
): FlatNode[] {
  const root = listings[""];
  if (!root) {
    return [];
  }
  const nodes: FlatNode[] = [];
  const walk = (entries: DirectoryEntry[], depth: number) => {
    for (const entry of entries) {
      const isExpanded = entry.kind === "directory" && expanded.has(entry.relativePath);
      const child = listings[entry.relativePath];
      nodes.push({
        entry,
        depth,
        expanded: isExpanded,
        loading: child?.loading ?? false,
      });
      if (isExpanded && child) {
        walk(child.entries, depth + 1);
      }
    }
  };
  walk(root.entries, 0);
  return nodes;
}

export function parentPath(relativePath: string): string {
  const index = relativePath.lastIndexOf("/");
  return index === -1 ? "" : relativePath.slice(0, index);
}
