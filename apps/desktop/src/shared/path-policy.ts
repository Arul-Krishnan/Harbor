import path from "node:path";

export const IGNORED_DIRECTORY_NAMES = new Set([
  "node_modules",
  ".git",
  "__pycache__",
  ".venv",
  "venv",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".turbo",
  "coverage",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".harbor",
  ".idea",
  ".gradle",
  ".parcel-cache",
  ".cache",
]);

export class PathRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathRejected";
  }
}

/** Turn Windows separators into the slash form Harbor stores. */
export function normalizeRelativeInput(input: string): string {
  return input.replaceAll("\\", "/");
}

export function assertSafeRelative(input: string): string {
  if (input.includes("\0")) {
    throw new PathRejected("That path is not allowed.");
  }
  const normalized = path.posix.normalize(normalizeRelativeInput(input));
  if (/^[a-zA-Z]:/.test(normalized) || normalized.startsWith("//")) {
    throw new PathRejected("That path is outside the opened folder.");
  }
  if (
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    path.posix.isAbsolute(normalized)
  ) {
    throw new PathRejected("That path is outside the opened folder.");
  }
  const segments = normalized.split("/").filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.some((segment) => segment === "..")) {
    throw new PathRejected("That path is outside the opened folder.");
  }
  if (segments.some((segment) => IGNORED_DIRECTORY_NAMES.has(segment))) {
    throw new PathRejected("That folder is hidden from the explorer.");
  }
  return segments.join("/");
}

export function resolveInside(root: string, relativePath: string): string {
  const safe = assertSafeRelative(relativePath);
  const rootResolved = path.resolve(root);
  const target = path.resolve(rootResolved, ...safe.split("/").filter(Boolean));
  const relative = path.relative(rootResolved, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new PathRejected("That path is outside the opened folder.");
  }
  return target;
}

export function toPosixRelative(root: string, absolutePath: string): string {
  const relative = path.relative(path.resolve(root), path.resolve(absolutePath));
  if (!relative) {
    return "";
  }
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new PathRejected("That path is outside the opened folder.");
  }
  return relative.split(path.sep).join("/");
}
