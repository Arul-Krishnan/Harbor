import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface WizardState {
  completed: boolean;
  cloudNoticeAccepted: boolean;
}

export function readWizard(dataDir: string): WizardState {
  try {
    const parsed = JSON.parse(readFileSync(path.join(dataDir, "wizard.json"), "utf8")) as Partial<WizardState>;
    return {
      completed: parsed.completed === true,
      cloudNoticeAccepted: parsed.cloudNoticeAccepted === true,
    };
  } catch {
    return { completed: false, cloudNoticeAccepted: false };
  }
}

export function writeWizard(dataDir: string, value: Partial<WizardState>): WizardState {
  const next = { ...readWizard(dataDir), ...value };
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(path.join(dataDir, "wizard.json"), `${JSON.stringify(next)}\n`, "utf8");
  return next;
}
