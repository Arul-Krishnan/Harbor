import { expect, test } from "vitest";
import { resolveLogDir } from "./log-path";

test("uses AppData for Windows logs and the data directory elsewhere", () => {
  expect(resolveLogDir("win32", "C:\\Users\\ada\\AppData\\Roaming", "C:\\Users\\ada\\.harbor")).toBe(
    "C:\\Users\\ada\\AppData\\Roaming\\Harbor\\logs",
  );
  expect(resolveLogDir("linux", "/home/ada/.config", "/home/ada/.harbor")).toBe("/home/ada/.harbor/logs");
});
