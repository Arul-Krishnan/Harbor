import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TextFile } from "@harbor/contracts";
import { resolveContained } from "../shared/contained-path";
import { PathRejected, assertSafeRelative } from "../shared/path-policy";
import { HistoryStore } from "./history-store";

export const MAX_TEXT_BYTES = 1_000_000;

const LANGUAGES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  json: "json",
  md: "markdown",
  css: "css",
  html: "html",
  yml: "yaml",
  yaml: "yaml",
  sh: "shell",
  rs: "rust",
  go: "go",
  java: "java",
  xml: "xml",
  toml: "ini",
};

export function languageFromPath(relativePath: string): string {
  const extension = path.posix.extname(relativePath).slice(1).toLowerCase();
  return LANGUAGES[extension] ?? "plaintext";
}

export async function readProjectFile(root: string, relativePath: string): Promise<TextFile> {
  const relative = assertSafeRelative(relativePath);
  const absolute = await resolveContained(root, relative);
  let info;
  try {
    info = await stat(absolute);
  } catch {
    throw new PathRejected("That file could not be read.");
  }
  if (!info.isFile()) {
    throw new PathRejected("That path is not a file.");
  }
  if (info.size > MAX_TEXT_BYTES) {
    throw new PathRejected("That file is too large to open in the editor.");
  }
  let buffer: Buffer;
  try {
    buffer = await readFile(absolute);
  } catch (error) {
    throw accessError(error, "That file could not be opened.");
  }
  if (buffer.includes(0)) {
    throw new PathRejected("Harbor edits text files. This one looks binary.");
  }
  const text = buffer.toString("utf8");
  return { relativePath: relative, text, byteLength: buffer.byteLength, language: languageFromPath(relative) };
}

export async function writeProjectFile(
  root: string,
  relativePath: string,
  text: string,
  history: HistoryStore,
): Promise<TextFile> {
  if (Buffer.byteLength(text) > MAX_TEXT_BYTES) {
    throw new PathRejected("That file is too large to save.");
  }
  const relative = assertSafeRelative(relativePath);
  const absolute = await resolveContained(root, relative);
  await snapshotIfPresent(root, relative, absolute, history, "save");
  await mkdir(path.dirname(absolute), { recursive: true });
  try {
    await writeFile(absolute, text, "utf8");
  } catch (error) {
    throw accessError(error, "That file could not be saved.");
  }
  return { relativePath: relative, text, byteLength: Buffer.byteLength(text), language: languageFromPath(relative) };
}

export async function createEntry(root: string, relativePath: string, kind: "file" | "directory"): Promise<void> {
  const absolute = await resolveContained(root, relativePath);
  try {
    await stat(absolute);
    throw new PathRejected("Something already uses that name.");
  } catch (error) {
    if (error instanceof PathRejected) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new PathRejected("That path could not be created.");
    }
  }
  if (kind === "directory") {
    await mkdir(absolute, { recursive: false });
    return;
  }
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, "", { flag: "wx" });
}

export async function renameEntry(
  root: string,
  from: string,
  to: string,
  confirmed: boolean,
  history: HistoryStore,
): Promise<void> {
  requireConfirmed(confirmed);
  const source = await resolveContained(root, from);
  const target = await resolveContained(root, to);
  await snapshotIfPresent(root, from, source, history, "rename");
  try {
    await stat(target);
    throw new PathRejected("Something already uses that name.");
  } catch (error) {
    if (error instanceof PathRejected) throw error;
  }
  await mkdir(path.dirname(target), { recursive: true });
  await rename(source, target);
}

export async function deleteEntry(
  root: string,
  relativePath: string,
  confirmed: boolean,
  history: HistoryStore,
): Promise<void> {
  requireConfirmed(confirmed);
  const absolute = await resolveContained(root, relativePath);
  const info = await stat(absolute);
  if (info.isDirectory()) {
    await snapshotTree(root, relativePath, absolute, history);
    await rm(absolute, { recursive: true, force: false });
    return;
  }
  await snapshotIfPresent(root, relativePath, absolute, history, "delete");
  await rm(absolute, { force: false });
}

export async function replaceProjectFile(
  root: string,
  relativePath: string,
  text: string,
  history: HistoryStore,
): Promise<void> {
  const absolute = await resolveContained(root, relativePath);
  await snapshotIfPresent(root, relativePath, absolute, history, "replace");
  await writeFile(absolute, text, "utf8");
}

function requireConfirmed(confirmed: boolean): void {
  if (confirmed !== true) {
    throw new PathRejected("Confirm this change in Harbor before it runs.");
  }
}

async function snapshotIfPresent(
  root: string,
  relativePath: string,
  absolute: string,
  history: HistoryStore,
  reason: "save" | "delete" | "rename" | "replace",
): Promise<void> {
  try {
    const info = await stat(absolute);
    if (!info.isFile() || info.size > MAX_TEXT_BYTES) return;
    const buffer = await readFile(absolute);
    if (buffer.includes(0)) return;
    await history.record(root, relativePath, buffer.toString("utf8"), reason);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

async function snapshotTree(root: string, relativePath: string, absolute: string, history: HistoryStore): Promise<void> {
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(absolute, { withFileTypes: true });
  if (entries.length > 50) {
    throw new PathRejected("This folder is too large to snapshot. Move it aside before deleting it here.");
  }
  for (const entry of entries) {
    const childRelative = relativePath ? `${relativePath}/${entry.name}` : entry.name;
    const childAbsolute = path.join(absolute, entry.name);
    if (entry.isDirectory()) {
      await snapshotTree(root, childRelative, childAbsolute, history);
    } else if (entry.isFile()) {
      await snapshotIfPresent(root, childRelative, childAbsolute, history, "delete");
    }
  }
}

function accessError(error: unknown, fallback: string): PathRejected {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
    return new PathRejected("That file is read-only or the folder is blocked.");
  }
  return new PathRejected(fallback);
}
