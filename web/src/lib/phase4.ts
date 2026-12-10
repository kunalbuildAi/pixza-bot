export type UserRole = "owner" | "admin" | "member";

export type AuthUserSummary = {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
};

export type PairingTokenSummary = {
  id: string;
  label: string;
  code: string;
  claimed: boolean;
  claimedDeviceName: string | null;
  createdAt: string;
  expiresAt: string;
  claimedAt: string | null;
};

export type RelayStatus = {
  configured: boolean;
  relayUrl: string | null;
  connected: boolean;
  lastConnectedAt: string | null;
  lastError: string | null;
};

export type BotGuardrails = {
  botSlug: string;
  dailyTokenCap: number | null;
  monthlyUsdCap: number | null;
  requireVaultOriginMatch: boolean;
  requireVaultConfirm: boolean;
  updatedAt: string;
};

export type ExtraChannelId = "telegram" | "slack" | "discord";

export type ExtraChannelState = {
  id: ExtraChannelId;
  label: string;
  configured: boolean;
  connected: boolean;
  statusText: string;
  defaultBotSlug: string | null;
  lastError: string | null;
};

export type AuditRow = {
  id: number;
  at: string;
  botSlug: string | null;
  action: string;
  target: string | null;
  status: string;
  runId: string | null;
  threadId: string | null;
  details: Record<string, unknown> | null;
};

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
    ...init,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body?.error === "string" ? body.error : `Request failed (${res.status})`);
  return body as T;
}

export const phase4Api = {
  // Pairing & relay (F7)
  pairingStatus: () => reqJson<{ pairings: PairingTokenSummary[]; relay: RelayStatus }>("/api/pairing/status"),
  createPairing: (label?: string) => reqJson<{ pairing: PairingTokenSummary }>("/api/pairing/create", { method: "POST", body: JSON.stringify({ label }) }),
  revokePairing: (id: string) => reqJson<{ revoked: boolean }>(`/api/pairing/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Guardrails (I6)
  getGuardrails: (botSlug: string) => reqJson<BotGuardrails>(`/api/guardrails/${encodeURIComponent(botSlug)}`),
  saveGuardrails: (botSlug: string, patch: Partial<BotGuardrails>) =>
    reqJson<BotGuardrails>(`/api/guardrails/${encodeURIComponent(botSlug)}`, { method: "PUT", body: JSON.stringify(patch) }),

  // Audit & multi-user auth (F8)
  listAudit: (botSlug?: string, limit = 100) =>
    reqJson<{ entries: AuditRow[] }>(`/api/audit?${new URLSearchParams({ ...(botSlug ? { bot: botSlug } : {}), limit: String(limit) })}`),
  listUsers: () => reqJson<{ mode: "single" | "multi"; users: AuthUserSummary[] }>("/api/auth/users"),
  createUser: (payload: { email: string; displayName?: string; password?: string; role: UserRole }) =>
    reqJson<{ user: AuthUserSummary }>("/api/auth/users", { method: "POST", body: JSON.stringify(payload) }),
  updateUser: (id: string, patch: { role?: UserRole; active?: boolean }) =>
    reqJson<{ user: AuthUserSummary }>(`/api/auth/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),

  // Extra channel adapters (Telegram, Slack, Discord)
  extraChannels: () => reqJson<{ channels: ExtraChannelState[] }>("/api/channels/extras"),
  configureExtraChannel: (
    id: ExtraChannelId,
    patch: { token?: string; webhookUrl?: string; defaultBotSlug?: string | null; enabled?: boolean },
  ) => reqJson<{ channels: ExtraChannelState[] }>(`/api/channels/${id}`, { method: "PUT", body: JSON.stringify(patch) }),
  disconnectExtraChannel: (id: ExtraChannelId) =>
    reqJson<{ channels: ExtraChannelState[] }>(`/api/channels/${id}`, { method: "DELETE" }),
};
