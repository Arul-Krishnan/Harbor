/**
 * Agent registry contract for Phases 5 and 6.
 * Types only. Harbor Phase 1 does not run agents.
 */

import type { ModelAssignment } from "./provider";

export interface JsonSchema {
  $schema?: string;
  type: string;
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface AgentPermissions {
  readFiles: boolean;
  proposePatches: boolean;
  runSandboxedCommands: boolean;
  network: false;
  approveOwnChanges: false;
}

export interface AgentDefinition {
  id: string;
  name: string;
  role: string;
  description: string;
  systemPrompt: string;
  modelAssignment: ModelAssignment;
  tools: string[];
  skills: string[];
  permissions: AgentPermissions;
  timeoutMs: number;
  maxRetries: number;
  tokenBudget: number;
  outputSchema: JsonSchema | null;
}

export interface AgentRegistry {
  list(): Promise<AgentDefinition[]>;
  get(id: string): Promise<AgentDefinition | null>;
  upsert(definition: AgentDefinition): Promise<void>;
  remove(id: string): Promise<void>;
}

export type WorkflowNodeKind = "sequential" | "parallel" | "conditional" | "approval";

export interface WorkflowCheckpoint {
  id: string;
  kind: "human-approval";
  prompt: string;
}

export interface TaskState {
  id: string;
  workflowId: string;
  status: "pending" | "running" | "waiting-approval" | "succeeded" | "failed" | "cancelled";
  agentId: string | null;
  attempt: number;
  promptTokens: number;
  completionTokens: number;
  error: string | null;
  updatedAt: string;
}
