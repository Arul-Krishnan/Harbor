/**
 * Finding and report contract for Phases 8–11.
 * Types only. Phase 1 stores no findings.
 */

export type Severity = "Critical" | "High" | "Medium" | "Low" | "Informational";

export type ValidationStatus =
  | "unreviewed"
  | "confirmed"
  | "rejected"
  | "needs-evidence"
  | "duplicate";

export interface Finding {
  id: string;
  category: string;
  severity: Severity;
  file: string | null;
  method: string | null;
  line: number | null;
  description: string;
  evidence: string;
  rootCause: string | null;
  businessImpact: string | null;
  recommendation: string;
  suggestedCode: string | null;
  confidence: number;
  validationStatus: ValidationStatus;
  scannerResultIds: string[];
  createdBy: { kind: "scanner" | "agent"; id: string };
}

export type ReportFormat = "pdf" | "html" | "json";

export interface ReportArtifact {
  id: string;
  projectId: string;
  format: ReportFormat;
  createdAt: string;
  path: string;
}
