import { execFile } from "node:child_process";
import type {
  GitBlameLine,
  GitBranch,
  GitCommit,
  GitFileChange,
  GitGutterHunk,
  GitStatus,
} from "@harbor/contracts";
import { resolveContained } from "../shared/contained-path";
import { PathRejected } from "../shared/path-policy";

const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,80}$/;

export async function gitStatus(root: string): Promise<GitStatus> {
  const inside = await run(root, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok) {
    return { available: false, detail: inside.detail, branch: null, files: [] };
  }
  const branch = await run(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const prefix = await gitPrefix(root);
  const porcelain = await run(root, ["status", "--porcelain=v1", "--untracked-files=all", "-z", "--", "."]);
  if (!porcelain.ok) {
    return { available: false, detail: porcelain.detail, branch: null, files: [] };
  }
  const nested = prefix.length > 0;
  return {
    available: true,
    detail: nested
      ? "Git is optional. This folder sits inside a larger repository, so Harbor lists only changes here."
      : "Git is optional. This folder is a repository.",
    branch: branch.ok ? branch.stdout.trim() : null,
    files: parsePorcelain(porcelain.stdout).flatMap((file) => {
      const local = localize(prefix, file.path);
      return local ? [{ ...file, path: local }] : [];
    }),
  };
}

export async function gitDiff(root: string, relativePath: string, staged: boolean): Promise<string> {
  await contained(root, relativePath);
  const args = ["diff", "--no-ext-diff", "--no-color", "--unified=3"];
  if (staged) args.push("--cached");
  args.push("--", relativePath);
  const result = await run(root, args);
  if (!result.ok) throw new PathRejected(result.detail);
  return result.stdout;
}

export async function gitHeadFile(root: string, relativePath: string): Promise<string> {
  await contained(root, relativePath);
  const spec = `${await gitPrefix(root)}${relativePath}`;
  const result = await run(root, ["show", `HEAD:${spec}`]);
  if (!result.ok) return "";
  return result.stdout;
}

export async function gitStage(root: string, relativePath: string, stage: boolean): Promise<void> {
  await contained(root, relativePath);
  const args = stage ? ["add", "--", relativePath] : ["restore", "--staged", "--", relativePath];
  const result = await run(root, args);
  if (!result.ok) throw new PathRejected(result.detail);
}

export async function gitCommit(root: string, message: string): Promise<string> {
  const text = message.trim();
  if (!text || text.includes("\0")) throw new PathRejected("Enter a commit message.");
  const result = await run(root, ["commit", "-m", text]);
  if (!result.ok) throw new PathRejected(result.detail);
  return result.stdout.trim();
}

export async function gitBranches(root: string): Promise<GitBranch[]> {
  const result = await run(root, ["branch", "--list", "--format=%(refname:short)%09%(HEAD)"]);
  if (!result.ok) throw new PathRejected(result.detail);
  return result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, head] = line.split("\t");
      return { name: name ?? "", current: head === "*" };
    })
    .filter((branch) => branch.name.length > 0);
}

export async function gitCreateBranch(root: string, name: string): Promise<void> {
  assertBranch(name);
  const result = await run(root, ["branch", "--", name]);
  if (!result.ok) throw new PathRejected(result.detail);
}

export async function gitSwitch(root: string, name: string): Promise<void> {
  assertBranch(name);
  const result = await run(root, ["switch", "--", name]);
  if (!result.ok) throw new PathRejected(result.detail);
}

export async function gitLog(root: string): Promise<GitCommit[]> {
  const result = await run(root, ["log", "-n", "40", "--pretty=format:%H%x1f%an%x1f%ad%x1f%s", "--date=iso-strict"]);
  if (!result.ok) return [];
  return result.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [hash, author, date, subject] = line.split("\x1f");
      return { hash: hash ?? "", author: author ?? "", date: date ?? "", subject: subject ?? "" };
    });
}

export async function gitBlame(root: string, relativePath: string): Promise<GitBlameLine[]> {
  await contained(root, relativePath);
  const result = await run(root, ["blame", "--line-porcelain", "--", relativePath]);
  if (!result.ok) throw new PathRejected(result.detail);
  return parseBlame(result.stdout);
}

export async function gitGutter(root: string, relativePath: string): Promise<GitGutterHunk[]> {
  await contained(root, relativePath);
  const result = await run(root, ["diff", "-U0", "--no-color", "--", relativePath]);
  if (!result.ok) return [];
  return parseHunks(result.stdout);
}

export async function gitPull(root: string, confirmed: boolean): Promise<string> {
  if (confirmed !== true) throw new PathRejected("Pull uses the network. Confirm it in Harbor first.");
  const result = await run(root, ["pull", "--ff-only"]);
  if (!result.ok) throw new PathRejected(result.detail);
  return result.stdout.trim();
}

export async function gitPush(root: string, confirmed: boolean): Promise<string> {
  if (confirmed !== true) throw new PathRejected("Push uses the network. Confirm it in Harbor first.");
  const result = await run(root, ["push"]);
  if (!result.ok) throw new PathRejected(result.detail);
  return result.stdout.trim();
}

async function gitPrefix(root: string): Promise<string> {
  const result = await run(root, ["rev-parse", "--show-prefix"]);
  if (!result.ok) return "";
  return result.stdout.trim();
}

function localize(prefix: string, gitPath: string): string | null {
  const normal = gitPath.replaceAll("\\", "/");
  if (!prefix) return normal;
  if (!normal.startsWith(prefix)) return null;
  const local = normal.slice(prefix.length);
  return local.length > 0 ? local : null;
}

function assertBranch(name: string): void {
  if (!BRANCH_NAME.test(name) || name.includes("..")) {
    throw new PathRejected("That branch name is not allowed.");
  }
}

async function contained(root: string, relativePath: string): Promise<void> {
  await resolveContained(root, relativePath);
}

function parsePorcelain(text: string): GitFileChange[] {
  const records = text.split("\0").filter(Boolean);
  const files: GitFileChange[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] ?? "";
    if (record.length < 4) continue;
    const code = record.slice(0, 2);
    const path = record.slice(3);
    const renamed = code.startsWith("R") || code.startsWith("C");
    files.push({
      path: renamed ? (records[index + 1] ?? path) : path,
      code,
      staged: code[0] !== " " && code[0] !== "?",
      unstaged: code[1] !== " " || code === "??",
    });
    if (renamed) index += 1;
  }
  return files;
}

function parseHunks(diff: string): GitGutterHunk[] {
  const hunks: GitGutterHunk[] = [];
  for (const line of diff.split("\n")) {
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!match) continue;
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    hunks.push({
      startLine: start,
      endLine: count === 0 ? start : start + count - 1,
      kind: count === 0 ? "delete" : "add",
    });
  }
  return hunks;
}

function parseBlame(text: string): GitBlameLine[] {
  const lines: GitBlameLine[] = [];
  let hash = "";
  let author = "";
  let summary = "";
  for (const line of text.split("\n")) {
    if (/^[0-9a-f]{8,40} /.test(line)) hash = line.split(" ")[0] ?? "";
    else if (line.startsWith("author ")) author = line.slice(7);
    else if (line.startsWith("summary ")) summary = line.slice(8);
    else if (line.startsWith("\t")) {
      lines.push({ hash, author, summary, line: lines.length + 1, text: line.slice(1) });
    }
  }
  return lines;
}

async function run(cwd: string, args: string[]): Promise<{ ok: true; stdout: string } | { ok: false; detail: string }> {
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        "git",
        args,
        {
          cwd,
          timeout: 20_000,
          maxBuffer: 2_000_000,
          windowsHide: true,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        },
        (error, out) => {
          if (error) reject(error);
          else resolve(out);
        },
      );
    });
    return { ok: true, stdout };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") return { ok: false, detail: "Git is not installed. Harbor still opens this folder." };
    const detail = (err.stderr || err.message || "Git failed.").trim();
    return { ok: false, detail };
  }
}
