/** Desktop editor, search, history, and terminal contracts. Phase 2. */

export interface EditorSettings {
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  tabSize: number;
  insertSpaces: boolean;
  wordWrap: "off" | "on";
  minimap: boolean;
  lineNumbers: "on" | "off";
  renderWhitespace: "none" | "all";
  cursorStyle: "line" | "block" | "underline";
  autoSave: "off" | "afterDelay";
  formatOnSave: boolean;
  bracketPairColorization: boolean;
  stickyScroll: boolean;
  theme: "dark" | "light" | "hc-dark" | "hc-light";
  zoomFactor: number;
  keybindings: Record<string, string>;
}

export interface TextFile {
  relativePath: string;
  text: string;
  byteLength: number;
  language: string;
}

export interface SearchQuery {
  query: string;
  regex?: boolean;
  matchCase?: boolean;
  wholeWord?: boolean;
}

export interface SearchMatch {
  relativePath: string;
  line: number;
  column: number;
  preview: string;
}

export interface SearchResponse {
  matches: SearchMatch[];
  truncated: boolean;
  filesScanned: number;
}

export type SnapshotReason = "save" | "delete" | "rename" | "replace";

export interface SnapshotRecord {
  id: string;
  relativePath: string;
  savedAt: string;
  bytes: number;
  reason: SnapshotReason;
}

export interface TerminalSessionInfo {
  id: string;
  cwd: string;
  shell: string;
  /** Harbor does not have a container runtime here. The session is still time-limited and scrubbed. */
  sandboxed: false;
  timeoutMs: number;
  message: string;
}

export interface TerminalChunk {
  id: string;
  data: string;
}

export interface TerminalExit {
  id: string;
  exitCode: number;
}

export interface LspPosition {
  relativePath: string;
  line: number;
  column: number;
}

export interface LspTextResult {
  text?: string;
  message?: string;
}

export interface LanguageSupport {
  mode: "builtin" | "server" | "none";
  detail: string;
}
