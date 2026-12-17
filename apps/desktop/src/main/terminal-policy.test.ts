import path from "node:path";
import { expect, test } from "vitest";
import { resolveShellCommand, scrubTerminalEnv, TERMINAL_NOTICE } from "./terminal-policy";

test("strips token-like environment variables from the terminal", () => {
  const env = scrubTerminalEnv({
    PATH: "/usr/bin",
    HOME: "/home/harbor",
    HARBOR_TOKEN: "super-secret-token",
    AWS_SECRET_ACCESS_KEY: "hidden",
    TERM: "dumb",
  });
  expect(env.PATH).toBe("/usr/bin");
  expect(env.HARBOR_TOKEN).toBeUndefined();
  expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  expect(env.TERM).toBe("xterm-256color");
  expect(TERMINAL_NOTICE).toContain("model-written");
});

test("picks PowerShell, cmd, Git Bash, or WSL on Windows", () => {
  const present = new Set([
    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    "C:\\Windows\\System32\\cmd.exe",
    "C:\\Program Files\\Git\\bin\\bash.exe",
    "C:\\Windows\\System32\\wsl.exe",
  ]);
  const env = { SystemRoot: "C:\\Windows", ProgramFiles: "C:\\Program Files", ComSpec: "C:\\Windows\\System32\\cmd.exe" };
  const exists = (file: string) => present.has(file);
  expect(resolveShellCommand("win32", "default", env, exists).file).toBe(
    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  expect(resolveShellCommand("win32", "cmd", env, exists).file).toBe("C:\\Windows\\System32\\cmd.exe");
  expect(resolveShellCommand("win32", "git-bash", env, exists).file).toBe("C:\\Program Files\\Git\\bin\\bash.exe");
  expect(resolveShellCommand("win32", "wsl", env, exists).file).toBe("C:\\Windows\\System32\\wsl.exe");
  expect(path.win32.isAbsolute(resolveShellCommand("win32", "powershell", env, exists).file)).toBe(true);
});
