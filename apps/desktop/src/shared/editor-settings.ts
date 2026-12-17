import type { EditorSettings } from "@harbor/contracts";

export type { EditorSettings };
export type ThemeName = EditorSettings["theme"];

export const defaultEditorSettings: EditorSettings = {
  fontSize: 13,
  fontFamily: '"IBM Plex Mono", "Cascadia Code", Consolas, monospace',
  lineHeight: 0,
  tabSize: 2,
  insertSpaces: true,
  wordWrap: "off",
  minimap: true,
  lineNumbers: "on",
  renderWhitespace: "none",
  cursorStyle: "line",
  autoSave: "off",
  formatOnSave: false,
  bracketPairColorization: true,
  stickyScroll: false,
  theme: "dark",
  zoomFactor: 1,
  keybindings: {},
};

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(3, Math.max(0.5, Math.round(value * 10) / 10));
}

export function mergeEditorSettings(value: unknown): EditorSettings {
  const source = value && typeof value === "object" ? (value as Partial<EditorSettings>) : {};
  const theme = source.theme;
  const safeTheme: ThemeName =
    theme === "light" || theme === "hc-dark" || theme === "hc-light" || theme === "dark" ? theme : "dark";
  const keybindings = source.keybindings && typeof source.keybindings === "object" ? source.keybindings : {};
  return {
    fontSize: clampNumber(source.fontSize, 8, 32, defaultEditorSettings.fontSize),
    fontFamily: typeof source.fontFamily === "string" && source.fontFamily.trim() ? source.fontFamily : defaultEditorSettings.fontFamily,
    lineHeight: clampNumber(source.lineHeight, 0, 48, 0),
    tabSize: clampNumber(source.tabSize, 1, 8, defaultEditorSettings.tabSize),
    insertSpaces: source.insertSpaces !== false,
    wordWrap: source.wordWrap === "on" ? "on" : "off",
    minimap: source.minimap !== false,
    lineNumbers: source.lineNumbers === "off" ? "off" : "on",
    renderWhitespace: source.renderWhitespace === "all" ? "all" : "none",
    cursorStyle: source.cursorStyle === "block" || source.cursorStyle === "underline" ? source.cursorStyle : "line",
    autoSave: source.autoSave === "afterDelay" ? "afterDelay" : "off",
    formatOnSave: source.formatOnSave === true,
    bracketPairColorization: source.bracketPairColorization !== false,
    stickyScroll: source.stickyScroll === true,
    theme: safeTheme,
    zoomFactor: clampZoom(typeof source.zoomFactor === "number" ? source.zoomFactor : 1),
    keybindings: Object.fromEntries(
      Object.entries(keybindings).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    ),
  };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
