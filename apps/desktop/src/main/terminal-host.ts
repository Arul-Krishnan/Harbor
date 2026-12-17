import { randomUUID } from "node:crypto";
import type { TerminalChunk, TerminalExit, TerminalSessionInfo } from "@harbor/contracts";
import { resolveContained } from "../shared/contained-path";
import {
  resolveShellCommand,
  scrubTerminalEnv,
  TERMINAL_MAX_OUTPUT,
  TERMINAL_MAX_WRITE,
  TERMINAL_NOTICE,
  TERMINAL_TIMEOUT_MS,
} from "./terminal-policy";

interface PtyLike {
  onData(listener: (data: string) => void): void;
  onExit(listener: (event: { exitCode: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

interface Session {
  id: string;
  term: PtyLike;
  timer: NodeJS.Timeout;
  output: number;
}

export class TerminalHost {
  private readonly sessions = new Map<string, Session>();

  async start(
    root: string,
    onData: (chunk: TerminalChunk) => void,
    onExit: (event: TerminalExit) => void,
    shellChoice?: string,
  ): Promise<TerminalSessionInfo> {
    const cwd = await resolveContained(root, "");
    const command = resolveShellCommand(process.platform, shellChoice, process.env);
    const shell = command.file;
    const pty = await import("node-pty");
    const id = randomUUID();
    const term = pty.spawn(shell, command.args, {
      name: "xterm-256color",
      cwd,
      env: scrubTerminalEnv(process.env),
      cols: 80,
      rows: 24,
    });
    const session: Session = {
      id,
      term,
      output: 0,
      timer: setTimeout(() => this.stop(id), TERMINAL_TIMEOUT_MS),
    };
    term.onData((data) => {
      const current = this.sessions.get(id);
      if (!current) return;
      current.output += data.length;
      if (current.output > TERMINAL_MAX_OUTPUT) {
        this.stop(id);
        return;
      }
      onData({ id, data });
    });
    term.onExit(({ exitCode }) => {
      const current = this.sessions.get(id);
      if (current) clearTimeout(current.timer);
      this.sessions.delete(id);
      onExit({ id, exitCode });
    });
    this.sessions.set(id, session);
    return { id, cwd, shell, sandboxed: false, timeoutMs: TERMINAL_TIMEOUT_MS, message: TERMINAL_NOTICE };
  }

  write(sessionId: string, data: string): void {
    if (typeof data !== "string" || data.length > TERMINAL_MAX_WRITE) {
      throw new Error("That terminal input is too large.");
    }
    this.require(sessionId).term.write(data);
  }

  resize(sessionId: string, cols: number, rows: number): void {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 2 || cols > 500 || rows > 200) {
      return;
    }
    this.require(sessionId).term.resize(cols, rows);
  }

  stop(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    clearTimeout(session.timer);
    this.sessions.delete(sessionId);
    try {
      session.term.kill();
    } catch {
      // The process may already be gone.
    }
  }

  stopAll(): void {
    for (const id of [...this.sessions.keys()]) this.stop(id);
  }

  private require(sessionId: string): Session {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error("That terminal is not running.");
    return session;
  }
}
