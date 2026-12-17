/**
 * Model provider contract for Phase 4.
 * Types only. No engine, download, or routing implementation ships in Phase 1.
 * Catalog entries are data. The application must not hardcode model ids or paths.
 */

export type ModelCapability = "coding" | "reasoning" | "lightweight" | "embedding" | "vision";

export type ModelEngine = "ollama" | "llama.cpp" | "vllm" | "transformers";

/** OSI-permissive means Apache-2.0, MIT, BSD, or an equivalent OSI license. */
export type LicenseClass =
  | "osi-permissive"
  | "open-weight-restricted"
  | "source-available"
  | "proprietary"
  | "unverified";

export type CommercialUse = "allowed" | "restricted" | "disallowed" | "unverified";

export interface ModelLicense {
  spdx: string | null;
  class: LicenseClass;
  commercialUse: CommercialUse;
  summary: string;
  url: string | null;
  verifiedOn: string | null;
}

export interface ModelCatalogEntry {
  id: string;
  family: string;
  displayName: string;
  capabilities: ModelCapability[];
  contextWindow: number;
  parameterCount: number | null;
  quantization: string | null;
  estimatedRamBytes: number | null;
  estimatedVramBytes: number | null;
  license: ModelLicense;
  engines: ModelEngine[];
}

export interface InstalledModel {
  catalogId: string;
  engine: ModelEngine;
  localPath: string;
  checksumSha256: string | null;
  loaded: boolean;
}

/** A local engine endpoint. Cloud hosts are out of contract. */
export interface LoopbackEndpoint {
  kind: "loopback";
  baseUrl: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface GenerateRequest {
  modelId: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface GenerateChunk {
  text: string;
  done: boolean;
  promptTokens?: number;
  completionTokens?: number;
}

export interface EmbedRequest {
  modelId: string;
  texts: string[];
}

export interface EmbedResponse {
  vectors: number[][];
  dimensions: number;
  modelId: string;
}

export interface ModelProvider {
  readonly engine: ModelEngine;
  health(): Promise<{ ok: boolean; detail?: string }>;
  listInstalled(): Promise<InstalledModel[]>;
  load(modelId: string): Promise<void>;
  unload(modelId: string): Promise<void>;
  generate(request: GenerateRequest, signal: AbortSignal): AsyncIterable<GenerateChunk>;
  embed?(request: EmbedRequest, signal: AbortSignal): Promise<EmbedResponse>;
}

export interface ModelAssignment {
  mode: "fixed" | "routing" | "fallback-chain";
  /** Catalog ids of locally installed models. Never a cloud model name. */
  modelIds: string[];
}
