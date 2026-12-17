import { appendFileSync, mkdirSync, statSync, renameSync } from "node:fs";
import path from "node:path";

export function createLogger(logDir: string) {
  const logFile = path.join(logDir, "desktop.log");

  function write(level: string, message: string): void {
    try {
      mkdirSync(logDir, { recursive: true });
      rotate(logFile);
      const line = `${new Date().toISOString()} ${level} ${message}\n`;
      appendFileSync(logFile, line, "utf8");
    } catch {
      // Logging must not take the window down.
    }
  }

  return {
    info(message: string) {
      write("INFO", message);
      console.info(message);
    },
    error(message: string) {
      write("ERROR", message);
      console.error(message);
    },
  };
}

function rotate(logFile: string): void {
  try {
    if (statSync(logFile).size < 2_000_000) {
      return;
    }
    renameSync(logFile, `${logFile}.1`);
  } catch {
    // A missing log is not an error.
  }
}
