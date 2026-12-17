import path from "node:path";

/** Windows logs live under %APPDATA%\\Harbor\\logs. Other systems use the data directory. */
export function resolveLogDir(platform: NodeJS.Platform, appData: string, dataDir: string): string {
  if (platform === "win32") {
    return path.win32.join(appData, "Harbor", "logs");
  }
  return path.posix.join(dataDir, "logs");
}
