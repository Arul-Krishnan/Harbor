import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { SearchMatch, SearchQuery, SearchResponse } from "@harbor/contracts";
import { resolveContained } from "../shared/contained-path";
import { IGNORED_DIRECTORY_NAMES, PathRejected } from "../shared/path-policy";
import { replaceProjectFile } from "./file-service";
import { HistoryStore } from "./history-store";

const MAX_FILE_BYTES = 512_000;
const MAX_MATCHES = 200;
const MAX_FILES = 4000;

export async function searchProject(root: string, query: SearchQuery): Promise<SearchResponse> {
  const needle = compile(query);
  const matches: SearchMatch[] = [];
  let filesScanned = 0;
  let truncated = false;
  await walk(root, root, async (relative, absolute) => {
    if (filesScanned >= MAX_FILES || matches.length >= MAX_MATCHES) {
      truncated = true;
      return false;
    }
    filesScanned += 1;
    const info = await stat(absolute);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return true;
    const buffer = await readFile(absolute);
    if (buffer.includes(0)) return true;
    const text = buffer.toString("utf8");
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      const column = findColumn(line, needle);
      if (column < 0) continue;
      matches.push({
        relativePath: relative,
        line: index + 1,
        column: column + 1,
        preview: line.trim().slice(0, 240),
      });
      if (matches.length >= MAX_MATCHES) {
        truncated = true;
        return false;
      }
    }
    return true;
  });
  return { matches, truncated, filesScanned };
}

export async function replaceInProject(
  root: string,
  query: SearchQuery,
  replacement: string,
  confirmed: boolean,
  history: HistoryStore,
): Promise<number> {
  if (confirmed !== true) {
    throw new PathRejected("Confirm this change in Harbor before it runs.");
  }
  let replaced = 0;
  const files: string[] = [];
  await walk(root, root, async (relative, absolute) => {
    if (files.length >= 200) return false;
    const info = await stat(absolute);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return true;
    const buffer = await readFile(absolute);
    if (buffer.includes(0)) return true;
    const pattern = compile(query);
    if (pattern.test(buffer.toString("utf8"))) files.push(relative);
    return true;
  });
  for (const relative of files) {
    const absolute = await resolveContained(root, relative);
    const text = (await readFile(absolute)).toString("utf8");
    const pattern = compile(query);
    if (!pattern.test(text)) continue;
    const next = text.replace(compile(query), () => {
      replaced += 1;
      return replacement;
    });
    await replaceProjectFile(root, relative, next, history);
  }
  return replaced;
}

export async function listProjectFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  await walk(root, root, async (relative) => {
    files.push(relative);
    return files.length < 2000;
  });
  return files;
}

function compile(query: SearchQuery): RegExp {
  if (!query.query) {
    throw new PathRejected("Enter text to search for.");
  }
  let source = query.query;
  if (!query.regex) {
    source = escapeRegExp(query.query);
  }
  if (query.wholeWord) {
    source = `\\b(?:${source})\\b`;
  }
  const flags = query.matchCase ? "g" : "gi";
  try {
    return new RegExp(source, flags);
  } catch {
    throw new PathRejected("That regular expression is not valid.");
  }
}

function findColumn(line: string, pattern: RegExp): number {
  pattern.lastIndex = 0;
  const match = pattern.exec(line);
  return match ? match.index : -1;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function walk(
  root: string,
  directory: string,
  visit: (relative: string, absolute: string) => Promise<boolean>,
): Promise<void> {
  const realRoot = await resolveContained(root, "");
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRECTORY_NAMES.has(entry.name)) continue;
    if (entry.isSymbolicLink()) continue;
    const absolute = path.join(directory, entry.name);
    const relative = path.relative(realRoot, absolute).split(path.sep).join("/");
    if (entry.isDirectory()) {
      await walk(root, absolute, visit);
      continue;
    }
    if (!entry.isFile()) continue;
    const keepGoing = await visit(relative, absolute);
    if (!keepGoing) return;
  }
}
