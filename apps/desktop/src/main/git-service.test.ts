import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { PathRejected } from "../shared/path-policy";
import { gitBlame, gitCommit, gitCreateBranch, gitHeadFile, gitLog, gitPull, gitPush, gitStage, gitStatus, gitSwitch } from "./git-service";

function repo(): string {
  process.env.GIT_AUTHOR_NAME = "Harbor";
  process.env.GIT_AUTHOR_EMAIL = "harbor@localhost";
  process.env.GIT_COMMITTER_NAME = "Harbor";
  process.env.GIT_COMMITTER_EMAIL = "harbor@localhost";
  const root = mkdtempSync(path.join(tmpdir(), "harbor-git-"));
  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Harbor",
        GIT_AUTHOR_EMAIL: "harbor@localhost",
        GIT_COMMITTER_NAME: "Harbor",
        GIT_COMMITTER_EMAIL: "harbor@localhost",
      },
    });
  git(["init", "-b", "main"]);
  writeFileSync(path.join(root, "note.txt"), "one\n");
  git(["add", "note.txt"]);
  git(["commit", "-m", "first"]);
  return root;
}

test("status, stage, commit, branch, log, and blame work without a shell", async () => {
  const root = repo();
  writeFileSync(path.join(root, "note.txt"), "two\n");
  const before = await gitStatus(root);
  expect(before.available).toBe(true);
  expect(before.files.some((file) => file.path === "note.txt" && file.unstaged)).toBe(true);
  await gitStage(root, "note.txt", true);
  const hash = await gitCommit(root, "second");
  expect(hash).toContain("second");
  await gitCreateBranch(root, "feature");
  await gitSwitch(root, "feature");
  const status = await gitStatus(root);
  expect(status.branch).toBe("feature");
  const log = await gitLog(root);
  expect(log.length).toBeGreaterThanOrEqual(2);
  const blame = await gitBlame(root, "note.txt");
  expect(blame[0]?.text).toBe("two");
}, 15000);

test("pull and push refuse to run until the person confirms", async () => {
  const root = repo();
  await expect(gitPull(root, false)).rejects.toBeInstanceOf(PathRejected);
  await expect(gitPush(root, false)).rejects.toBeInstanceOf(PathRejected);
  await expect(gitPull(root, true)).rejects.toThrow(/network|remote|No configured/i);
});

test("a nested folder does not list or address the parent repository", async () => {
  process.env.GIT_AUTHOR_NAME = "Harbor";
  process.env.GIT_AUTHOR_EMAIL = "harbor@localhost";
  process.env.GIT_COMMITTER_NAME = "Harbor";
  process.env.GIT_COMMITTER_EMAIL = "harbor@localhost";
  const root = mkdtempSync(path.join(tmpdir(), "harbor-git-nest-"));
  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      env: process.env,
    });
  git(["init", "-b", "main"]);
  writeFileSync(path.join(root, "README.md"), "parent\n");
  mkdirSync(path.join(root, "app"));
  writeFileSync(path.join(root, "app", "note.txt"), "child\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  writeFileSync(path.join(root, "README.md"), "parent changed\n");
  writeFileSync(path.join(root, "app", "note.txt"), "child changed\n");
  const status = await gitStatus(path.join(root, "app"));
  expect(status.files.map((file) => file.path)).toEqual(["note.txt"]);
  expect(status.detail).toContain("larger repository");
  const original = await gitHeadFile(path.join(root, "app"), "note.txt");
  expect(original).toBe("child\n");
});

test("a folder that is not a repository stays openable", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "harbor-nogit-"));
  const status = await gitStatus(root);
  expect(status.available).toBe(false);
  expect(status.files).toEqual([]);
});
