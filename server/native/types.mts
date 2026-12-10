export type ModelOptionChoice = {
  id: string;
  label: string;
  description?: string;
  isDefault?: boolean;
};

export type ModelOptionDescriptor =
  | {
      id: string;
      label: string;
      description?: string;
      type: "select";
      options: ModelOptionChoice[];
      currentValue?: string;
    }
  | {
      id: string;
      label: string;
      description?: string;
      type: "boolean";
      currentValue?: boolean;
    };

export type EngineModelSelection = {
  instanceId: string;
  model: string;
  options?: Array<{ id: string; value: string | boolean }>;
};

export type EngineProviderModel = {
  slug: string;
  name: string;
  shortName?: string;
  subProvider?: string;
  aliases?: string[];
  isCustom?: boolean;
  isDefault?: boolean;
  capabilities?: { optionDescriptors?: ModelOptionDescriptor[] };
};

export type EngineProvider = {
  instanceId: string;
  driver: string;
  displayName: string;
  enabled: boolean;
  installed: boolean;
  version?: string | null;
  status: "ready" | "disabled" | "unavailable" | "error";
  message?: string;
  checkedAt: string;
  showInteractionModeToggle?: boolean;
  reportsContextWindow?: boolean;
  models: EngineProviderModel[];
  skills?: unknown[];
};

export type EngineProject = {
  id: string;
  title: string;
  hasCustomTitle: boolean;
  workspaceRoot: string;
  repositoryIdentity: unknown;
  defaultModelSelection: EngineModelSelection | null;
  defaultThreadEnvMode: string | null;
  autoPull: boolean;
  faviconPath: string | null;
  projectIcon: unknown;
  scripts: unknown[];
  trackedFolders: string[];
  pinnedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EngineThreadLineage = {
  parentThreadId: string | null;
  relationshipToParent: "subagent" | "side_chat" | "fork" | null;
  rootThreadId: string;
};

export type EngineThread = {
  createdBy: "user" | "agent" | "system";
  creationSource: "web" | "mobile" | "mcp" | "provider" | "server";
  id: string;
  projectId: string | null;
  title: string | null;
  providerInstanceId: string | null;
  modelSelection: EngineModelSelection | null;
  runtimeMode: string;
  interactionMode: string;
  branch: string | null;
  worktreePath: string | null;
  pullRequests: unknown[];
  lineage: EngineThreadLineage;
  forkedFrom: unknown;
  activeProviderThreadId: string | null;
  latestRunId: string | null;
  latestRunRequestedAt: string | null;
  latestRunStartedAt: string | null;
  latestRunCompletedAt: string | null;
  latestRunStopRequested: boolean;
  latestRunBackgroundWake: boolean;
  activeRunId: string | null;
  activityRunStartedAt: string | null;
  activityRunStatus: string | null;
  blockedOnThreadWait: boolean;
  status: string;
  lastError: string | null;
  lastErrorClass: string | null;
  lastErrorCode: string | null;
  usageLimitResetAt: string | null;
  pendingRuntimeRequest: Record<string, unknown> | null;
  pendingGuestMessageCount: number;
  latestVisibleMessage: string | null;
  latestUserMessageAt: string | null;
  latestUserAuthoredMessageAt: string | null;
  hasActionableProposedPlan: boolean;
  pendingBackgroundTasks: unknown[];
  providerInstanceHistory: string[];
  goal: string | null;
  itemCount: number;
  visibleItemCount: number;
  group?: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  settledOverride: boolean | null;
  settledAt: string | null;
  unsettledAt: string | null;
  snoozedUntil: string | null;
  snoozedAt: string | null;
  limitRecovery: unknown;
  pinnedAt: string | null;
  autoSettleDisabledAt: string | null;
  pinOrderKey: string | null;
  lastVisitedAt: string | null;
  opens: unknown;
  titleRegeneration: unknown;
  lastTitleRegeneration: unknown;
  deletedAt: string | null;
};

export type EngineTurnItem = {
  id: string;
  threadId: string;
  runId: string | null;
  ordinal: number;
  status: string;
  title: string | null;
  type: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  parentItemId: string | null;
  [k: string]: unknown;
};

export type EngineRun = {
  id: string;
  threadId: string;
  ordinal: number;
  userMessageId: string;
  status: string;
  requestedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  modelSelection: EngineModelSelection;
  errorMessage?: string | null;
};

export type EngineScheduledTask = {
  id: string;
  title: string;
  prompt: string;
  enabled: boolean;
  schedule:
    | { type: "interval"; everyMs: number }
    | { type: "fixed_time"; timeOfDay: string; weekdays?: number[] }
    | { type: "once"; runAt: string }
    | { type: "webhook"; token?: string; [k: string]: unknown };
  projectId: string | null;
  threadId: string | null;
  threadMode?: "new_thread" | "continue" | "fresh_session";
  modelSelection?: EngineModelSelection | null;
  runtimeMode?: string;
  interactionMode?: string;
  workspaceStrategy?: unknown;
  createdBy?: "user" | "agent" | "system";
  creationSource?: "web" | "mobile" | "mcp" | "provider" | "server";
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastRunError: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
};

export type EngineSettings = {
  providerInstances: Record<string, Record<string, unknown>>;
  textGenerators: Record<string, Record<string, unknown>>;
  mcpServers: Record<string, Record<string, unknown>>;
  projectSettingsOverrides: Record<string, Record<string, unknown>>;
  providerModelPreferences: Record<string, { hiddenModels: string[]; modelOrder: string[] }>;
  fallbackModelSelection: EngineModelSelection | null;
  snoozePresets: unknown[];
  enableThreadGroups?: boolean;
  [k: string]: unknown;
};
