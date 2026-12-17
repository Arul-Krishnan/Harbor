import { existsSync } from "node:fs";
import path from "node:path";

export const TERMINAL_TIMEOUT_MS = 30 * 60 * 1000;
export const TERMINAL_MAX_WRITE = 8_192;
export const TERMINAL_MAX_OUTPUT = 2_000_000;

const SECRET_KEY = /token|secret|password|passwd|credential|api_key|access_key/i;

export function scrubTerminalEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (key === "HARBOR_TOKEN" || SECRET_KEY.test(key)) continue;
    next[key] = value;
  }
  next.TERM = "xterm-256color";
  return next;
}

export type ShellChoice = "default" | "powershell" | "cmd" | "git-bash" | "wsl" | "bash";

export function resolveShellCommand(
  platform: NodeJS.Platform,
  choice: string | undefined,
  env: NodeJS.ProcessEnv,
  exists: (file: string) => boolean = existsSync,
): { file: string; args: string[] } {
  const selected = (choice || "default") as ShellChoice;
  if (platform === "win32") {
    const root = env.SystemRoot || "C:\\Windows";
    const system = path.win32.join(root, "System32");
    const cmd = env.ComSpec || env.COMSPEC || path.win32.join(system, "cmd.exe");
    const powershell = path.win32.join(system, "WindowsPowerShell", "v1.0", "powershell.exe");
    const pwsh = path.win32.join(env.ProgramFiles || "C:\\Program Files", "PowerShell", "7", "pwsh.exe");
    const gitBash = path.win32.join(env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe");
    const wsl = path.win32.join(system, "wsl.exe");
    if (selected === "cmd") return { file: cmd, args: [] };
    if (selected === "git-bash" && exists(gitBash)) return { file: gitBash, args: ["--login", "-i"] };
    if (selected === "wsl" && exists(wsl)) return { file: wsl, args: [] };
    if (exists(pwsh) && (selected === "powershell" || selected === "default")) return { file: pwsh, args: ["-NoLogo"] };
    if (exists(powershell)) return { file: powershell, args: ["-NoLogo"] };
    return { file: cmd, args: [] };
  }
  if (selected === "bash" || selected === "default") {
    const requested = env.SHELL;
    if (requested && path.isAbsolute(requested) && !requested.includes("\0") && exists(requested)) {
      return { file: requested, args: [] };
    }
    if (exists("/bin/bash")) return { file: "/bin/bash", args: [] };
  }
  return { file: "/bin/sh", args: [] };
}

export function resolveShell(env: NodeJS.ProcessEnv): string {
  return resolveShellCommand(process.platform, "default", env).file;
}

export const TERMINAL_NOTICE =
  "This terminal runs as you, in the open folder, and stops after 30 minutes. Harbor has no channel that runs model-written commands here.";
