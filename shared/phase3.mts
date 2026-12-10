export type FailoverErrorKind = "rate_limit" | "quota" | "timeout" | "server_error";

export type ModelTarget = {
  provider: string;
  modelId: string;
  harness?: string;
};

export type FailoverPolicy = {
  enabled: boolean;
  chain: ModelTarget[];
  retryOn: FailoverErrorKind[];
  cooldownMs: number;
  maxSwitchesPerTurn: number;
};

export type FailoverEvent = {
  at: string;
  threadId: string;
  botSlug?: string | null;
  from: ModelTarget | null;
  to: ModelTarget;
  reason: FailoverErrorKind;
  detail: string;
};

export const DEFAULT_FAILOVER_POLICY: FailoverPolicy = {
  enabled: false,
  chain: [],
  retryOn: ["rate_limit", "quota", "timeout", "server_error"],
  cooldownMs: 300_000,
  maxSwitchesPerTurn: 2,
};

export type TaskQueueStatus = "queued" | "running" | "paused" | "done" | "failed" | "canceled";

export type TaskQueueItem = {
  id: string;
  botSlug: string;
  roomId: string | null;
  prompt: string;
  priority: number;
  position: number;
  status: TaskQueueStatus;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type WhatsAppMode = "personal" | "dedicated";

export type WhatsAppPendingSender = {
  senderId: string;
  displayName: string;
  code: string;
  lastMessage: string;
  requestedAt: string;
};

export type WhatsAppAllowEntry = {
  senderId: string;
  botSlug: string | null;
  approvedAt: string;
};

export type WhatsAppStatus = {
  linked: boolean;
  connecting: boolean;
  driverReady: boolean;
  mode: WhatsAppMode;
  defaultBotSlug: string | null;
  phoneNumber: string | null;
  qrCode: string | null;
  pairingCode: string | null;
  lastError: string | null;
  allowlist: WhatsAppAllowEntry[];
  pending: WhatsAppPendingSender[];
};

export function modelTargetKey(target: Pick<ModelTarget, "provider" | "modelId">): string {
  return `${target.provider}:${target.modelId}`;
}

export function normalizeFailoverPolicy(raw: unknown): FailoverPolicy {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_FAILOVER_POLICY };
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : DEFAULT_FAILOVER_POLICY.enabled;
  const rawChain = Array.isArray(obj.chain) ? obj.chain : [];
  const chain: ModelTarget[] = [];
  const seen = new Set<string>();
  for (const item of rawChain) {
    if (!item || typeof item !== "object") continue;
    const provider = String((item as Record<string, unknown>).provider ?? "").trim();
    const modelId = String((item as Record<string, unknown>).modelId ?? "").trim();
    const harnessRaw = (item as Record<string, unknown>).harness;
    const harness = typeof harnessRaw === "string" && harnessRaw.trim() ? harnessRaw.trim() : undefined;
    if (!provider || !modelId) continue;
    const key = `${provider}:${modelId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    chain.push(harness ? { provider, modelId, harness } : { provider, modelId });
  }
  const allowedReasons = new Set<FailoverErrorKind>(["rate_limit", "quota", "timeout", "server_error"]);
  const retryOn = Array.isArray(obj.retryOn)
    ? [...new Set(obj.retryOn.filter((r): r is FailoverErrorKind => typeof r === "string" && allowedReasons.has(r as FailoverErrorKind)))]
    : [...DEFAULT_FAILOVER_POLICY.retryOn];
  const cooldownMs =
    typeof obj.cooldownMs === "number" && Number.isFinite(obj.cooldownMs) && obj.cooldownMs >= 5_000 && obj.cooldownMs <= 3_600_000
      ? Math.round(obj.cooldownMs)
      : DEFAULT_FAILOVER_POLICY.cooldownMs;
  const maxSwitchesPerTurn =
    typeof obj.maxSwitchesPerTurn === "number" && Number.isInteger(obj.maxSwitchesPerTurn) && obj.maxSwitchesPerTurn >= 1 && obj.maxSwitchesPerTurn <= 5
      ? obj.maxSwitchesPerTurn
      : DEFAULT_FAILOVER_POLICY.maxSwitchesPerTurn;
  return { enabled, chain, retryOn, cooldownMs, maxSwitchesPerTurn };
}
