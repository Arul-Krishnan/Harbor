export type {
  ApiErrorBody,
  BackendRequest,
  BackendResult,
  ConnectionState,
  ConnectionStatus,
  DirectoryEntry,
  DirectoryListing,
  EntryKind,
  FsEvent,
  DebugAction,
  DebugBreakpoint,
  DebugLaunch,
  DebugSnapshot,
  HarborApi,
  HealthResponse,
  HeartbeatPayload,
  HelloPayload,
  MetaResponse,
  NetworkRequiredFeature,
  ProjectListResponse,
  ProjectRecord,
  ProjectSession,
  RuntimeInfo,
  ServerEvent,
  UiPreference,
} from "./phase1";

export type {
  LanguageSupport,
  LspPosition,
  LspTextResult,
  SearchMatch,
  SearchQuery,
  SearchResponse,
  SnapshotReason,
  SnapshotRecord,
  TerminalChunk,
  TerminalExit,
  TerminalSessionInfo,
  EditorSettings,
  TextFile,
} from "./phase2";

export type { GitBlameLine, GitBranch, GitCommit, GitFileChange, GitGutterHunk, GitStatus } from "./git";

export type {
  ChatMessage,
  CommercialUse,
  EmbedRequest,
  EmbedResponse,
  GenerateChunk,
  GenerateRequest,
  InstalledModel,
  LicenseClass,
  LoopbackEndpoint,
  ModelAssignment,
  ModelCapability,
  ModelCatalogEntry,
  ModelEngine,
  ModelLicense,
  ModelProvider,
} from "./spec/provider";

export type {
  AgentDefinition,
  AgentPermissions,
  AgentRegistry,
  JsonSchema,
  TaskState,
  WorkflowCheckpoint,
  WorkflowNodeKind,
} from "./spec/agents";

export type { Finding, ReportArtifact, ReportFormat, Severity, ValidationStatus } from "./spec/findings";

export type { ScannerExecutionStatus, ScannerResult, ScannerRun } from "./spec/scanners";
