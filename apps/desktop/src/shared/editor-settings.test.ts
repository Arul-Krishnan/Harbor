import { expect, test } from "vitest";
import { clampZoom, mergeEditorSettings } from "./editor-settings";

test("keeps a zoom factor inside the window range", () => {
  expect(clampZoom(1.26)).toBe(1.3);
  expect(clampZoom(9)).toBe(3);
  expect(clampZoom(Number.NaN)).toBe(1);
});

test("fills missing editor settings and rejects an unknown theme", () => {
  const settings = mergeEditorSettings({ fontSize: 18, theme: "hc-dark", wordWrap: "on" });
  expect(settings.fontSize).toBe(18);
  expect(settings.theme).toBe("hc-dark");
  expect(settings.wordWrap).toBe("on");
  expect(settings.minimap).toBe(true);
  expect(mergeEditorSettings({ theme: "neon" as "dark" }).theme).toBe("dark");
});
