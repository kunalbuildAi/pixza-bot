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

export function normalizeGuardrails(botSlug: string, raw: unknown): BotGuardrails {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const dailyRaw = Number(input.dailyTokenCap);
  const monthlyRaw = Number(input.monthlyUsdCap);
  return {
    botSlug,
    dailyTokenCap: Number.isFinite(dailyRaw) && dailyRaw > 0 ? Math.min(100_000_000, Math.round(dailyRaw)) : null,
    monthlyUsdCap: Number.isFinite(monthlyRaw) && monthlyRaw > 0 ? Math.min(100_000, Math.round(monthlyRaw * 100) / 100) : null,
    requireVaultOriginMatch: input.requireVaultOriginMatch !== false,
    requireVaultConfirm: input.requireVaultConfirm === true,
    updatedAt: typeof input.updatedAt === "string" && input.updatedAt ? input.updatedAt : new Date().toISOString(),
  };
}
