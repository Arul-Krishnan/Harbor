import type { ApiErrorBody, HealthResponse, MetaResponse, ProjectListResponse, ProjectRecord } from "@harbor/contracts";
import { getDesktop } from "../desktop/bridge";
import { useConnectionStore } from "../store/connection-store";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

async function request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const result = await getDesktop().backendRequest({ method, path, body });
  if (!result.ok) {
    const payload = isErrorBody(result.body) ? result.body.error : null;
    throw new ApiError(
      result.status,
      payload?.code ?? "backend_unavailable",
      payload?.message ?? "The local service could not complete that request.",
    );
  }
  return result.body as T;
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  if (!value || typeof value !== "object" || !("error" in value)) return false;
  const error = (value as { error?: { code?: unknown; message?: unknown } }).error;
  return Boolean(error && typeof error.code === "string" && typeof error.message === "string");
}

export function listProjects(): Promise<ProjectRecord[]> {
  return request<ProjectListResponse>("GET", "/api/v1/projects").then((body) => body.projects);
}

export function registerProject(rootPath: string): Promise<ProjectRecord> {
  return request<ProjectRecord>("POST", "/api/v1/projects", { rootPath });
}

export function deleteProject(id: string): Promise<void> {
  return request<void>("DELETE", `/api/v1/projects/${id}`);
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("GET", "/api/v1/health");
}

export function getMeta(): Promise<MetaResponse> {
  return request<MetaResponse>("GET", "/api/v1/meta");
}

export interface ActiveModelDefault {
  modelId: string | null;
  quantization: string | null;
  message: string | null;
  swapBeforeLoad: boolean;
}

export interface CatalogModelRow {
  id: string;
  displayName: string;
  categories: string[];
}

export interface ModelCatalogView {
  activeProfile: string;
  memory: { memoryBudgetBytes: number; maxResidentLargeModels: number; sequentialLoading: boolean } | null;
  activeDefaults: Record<string, ActiveModelDefault>;
  models?: CatalogModelRow[];
}

export function getModelCatalog(): Promise<ModelCatalogView> {
  return request<ModelCatalogView>("GET", "/api/v1/catalog/models");
}

export async function refreshBackendInfo(): Promise<void> {
  try {
    const [health, meta] = await Promise.all([getHealth(), getMeta()]);
    useConnectionStore.getState().setHealth(health);
    useConnectionStore.getState().setMeta(meta);
  } catch (error) {
    useConnectionStore.getState().push(
      "error",
      error instanceof Error ? error.message : "The local service did not answer a health check.",
    );
  }
}
