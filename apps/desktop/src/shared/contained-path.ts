import { realpath } from "node:fs/promises";
import path from "node:path";
import { PathRejected, resolveInside } from "./path-policy";

/** Resolve a project-relative path and refuse symlink targets that leave the root. */
export async function resolveContained(root: string, relativePath: string): Promise<string> {
  const realRoot = await realpath(root);
  const target = resolveInside(realRoot, relativePath);
  try {
    const realTarget = await realpath(target);
    assertInside(realRoot, realTarget);
    return realTarget;
  } catch (error) {
    if (error instanceof PathRejected) {
      throw error;
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      throw new PathRejected("That path could not be resolved.");
    }
    const parent = path.dirname(target);
    let realParent: string;
    try {
      realParent = await realpath(parent);
    } catch {
      throw new PathRejected("That path could not be resolved.");
    }
    assertInside(realRoot, realParent);
    return target;
  }
}

function assertInside(root: string, candidate: string): void {
  const relative = path.relative(root, candidate);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new PathRejected("That path is outside the opened folder.");
  }
}
