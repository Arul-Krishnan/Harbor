import { watch, type FSWatcher } from "chokidar";
import path from "node:path";
import type { EntryKind, FsEvent } from "@harbor/contracts";
import { IGNORED_DIRECTORY_NAMES, toPosixRelative } from "../shared/path-policy";

export function watchProject(root: string, rootId: string, onEvent: (event: FsEvent) => void): FSWatcher {
  const watcher = watch(root, {
    ignoreInitial: true,
    followSymlinks: false,
    awaitWriteFinish: false,
    ignored: (watchedPath: string) => isIgnored(root, watchedPath),
  });

  const emit = (type: FsEvent["type"], absolutePath: string | undefined, kind?: EntryKind) => {
    if (!absolutePath) {
      onEvent({ rootId, type, kind });
      return;
    }
    let relativePath = "";
    try {
      relativePath = toPosixRelative(root, absolutePath);
    } catch {
      return;
    }
    if (!relativePath || relativePath.split("/").some((segment) => IGNORED_DIRECTORY_NAMES.has(segment))) {
      return;
    }
    onEvent({ rootId, type, relativePath, kind });
  };

  watcher.on("add", (filePath) => emit("created", filePath, "file"));
  watcher.on("addDir", (dirPath) => emit("created", dirPath, "directory"));
  watcher.on("unlink", (filePath) => emit("deleted", filePath, "file"));
  watcher.on("unlinkDir", (dirPath) => emit("deleted", dirPath, "directory"));
  watcher.on("change", (filePath) => emit("changed", filePath, "file"));
  watcher.on("ready", () => onEvent({ rootId, type: "ready" }));
  watcher.on("error", (error: unknown) => {
    const message = error instanceof Error ? error.message : "The folder watch failed.";
    onEvent({ rootId, type: "error", message });
  });
  return watcher;
}

export function shouldIgnoreWatchPath(root: string, watchedPath: string): boolean {
  const relative = path.relative(root, watchedPath);
  if (!relative) {
    return false;
  }
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return true;
  }
  return relative.split(path.sep).some((segment) => IGNORED_DIRECTORY_NAMES.has(segment));
}

function isIgnored(root: string, watchedPath: string): boolean {
  return shouldIgnoreWatchPath(root, watchedPath);
}
