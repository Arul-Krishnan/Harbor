/** Optional Git. Opening a folder never requires a repository. */

export interface GitFileChange {
  path: string;
  code: string;
  staged: boolean;
  unstaged: boolean;
}

export interface GitStatus {
  available: boolean;
  detail: string;
  branch: string | null;
  files: GitFileChange[];
}

export interface GitBranch {
  name: string;
  current: boolean;
}

export interface GitCommit {
  hash: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitBlameLine {
  hash: string;
  author: string;
  summary: string;
  line: number;
  text: string;
}

export interface GitGutterHunk {
  startLine: number;
  endLine: number;
  kind: "add" | "delete";
}
