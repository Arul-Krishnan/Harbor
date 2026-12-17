/**
 * Scanner result contract for Phase 9.
 * A scanner result is evidence from a tool process. Agents may correlate these
 * records later. They must not invent rows in this shape.
 */

import type { Severity } from "./findings";

export type ScannerExecutionStatus = "success" | "failed" | "skipped" | "timed-out";

export interface ScannerResult {
  id: string;
  scanner: string;
  scannerVersion: string;
  ruleId: string;
  file: string | null;
  line: number | null;
  severity: Severity;
  evidence: string;
  executionStatus: ScannerExecutionStatus;
  startedAt: string;
  finishedAt: string;
  rawFingerprint: string;
}

export interface ScannerRun {
  id: string;
  scanner: string;
  scannerVersion: string;
  status: ScannerExecutionStatus;
  command: string[];
  exitCode: number | null;
  startedAt: string;
  finishedAt: string;
  results: ScannerResult[];
}
