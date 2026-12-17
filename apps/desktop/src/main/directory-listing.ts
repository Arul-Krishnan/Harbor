import { lstat, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { DirectoryEntry, DirectoryListing, EntryKind } from "@harbor/contracts";
import { IGNORED_DIRECTORY_NAMES, PathRejected, assertSafeRelative, resolveInside } from "../shared/path-policy";

export const MAX_DIRECTORY_ENTRIES = 5000;

export async function listDirectory(root: string, relativePath: string): Promise<DirectoryListing> {
  const safe = assertSafeRelative(relativePath);
  const realRoot = await realpath(root);
  const target = resolveInside(realRoot, safe);
  let realTarget: string;
  try {
    realTarget = await realpath(target);
  } catch {
    throw new PathRejected("That folder could not be read.");
  }
  const escaped = path.relative(realRoot, realTarget);
  if (escaped.startsWith("..") || path.isAbsolute(escaped)) {
    throw new PathRejected("That path is outside the opened folder.");
  }
  const targetStat = await stat(realTarget);
  if (!targetStat.isDirectory()) {
    throw new PathRejected("That path is not a folder.");
  }

  let dirents;
  try {
    dirents = await readdir(realTarget, { withFileTypes: true });
  } catch {
    throw new PathRejected("That folder could not be read.");
  }

  const entries: DirectoryEntry[] = [];
  for (const dirent of dirents) {
    if (IGNORED_DIRECTORY_NAMES.has(dirent.name) || dirent.name === "." || dirent.name === "..") {
      continue;
    }
    const kind = kindOf(dirent);
    if (!kind) {
      continue;
    }
    const absolute = path.join(realTarget, dirent.name);
    let size: number | null = null;
    let modifiedAt: string | null = null;
    try {
      const info = await lstat(absolute);
      size = kind === "file" ? info.size : null;
      modifiedAt = info.mtime.toISOString();
    } catch {
      size = null;
      modifiedAt = null;
    }
    entries.push({
      name: dirent.name,
      relativePath: safe ? `${safe}/${dirent.name}` : dirent.name,
      kind,
      size,
      modifiedAt,
    });
  }

  entries.sort((left, right) => {
    const rank = kindRank(left.kind) - kindRank(right.kind);
    if (rank !== 0) {
      return rank;
    }
    return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
  });

  return {
    entries: entries.slice(0, MAX_DIRECTORY_ENTRIES),
    truncated: entries.length > MAX_DIRECTORY_ENTRIES,
  };
}

function kindOf(dirent: { isSymbolicLink: () => boolean; isDirectory: () => boolean; isFile: () => boolean }): EntryKind | null {
  if (dirent.isSymbolicLink()) {
    return "symlink";
  }
  if (dirent.isDirectory()) {
    return "directory";
  }
  if (dirent.isFile()) {
    return "file";
  }
  return null;
}

function kindRank(kind: EntryKind): number {
  if (kind === "directory") {
    return 0;
  }
  if (kind === "symlink") {
    return 1;
  }
  return 2;
}
