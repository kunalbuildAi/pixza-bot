import type { IncomingMessage } from "node:http";
import { normalizeGuardrails, type BotGuardrails } from "../shared/phase4.mts";
import type { ThreebotDb } from "./db.mts";
import type { GatewayEventName } from "./routes/events.mts";
import { createRouter, type RouteContext, type SendFn } from "./routes/router.mts";

/** Exact scheme + host + optional port match for domain-scoped Vault origin checks (I6). */
export function matchesExactOrigin(tabUrl: string, savedWebsite: string): boolean {
  try {
    const tab = new URL(tabUrl);
    const saved = new URL(savedWebsite.includes("://") ? savedWebsite : `https://${savedWebsite}`);
    return tab.origin === saved.origin;
  } catch {
    return false;
  }
}

/** Per-Bot spend/token caps + Vault origin/confirmation guardrails (I6). */
export function createGuardrailsService({
  db,
  events,
  recordAudit,
}: {
  db: ThreebotDb;
  events?: { emit: (topic: GatewayEventName, data?: unknown) => void };
  recordAudit?: (entry: { botSlug?: string; action: string; target?: string; status?: "ok" | "error" | "denied"; details?: Record<string, unknown> }) => void;
}) {
  function get(botSlug: string): BotGuardrails {
    const row = db.raw
      .prepare("SELECT bot_slug, daily_token_cap, monthly_usd_cap, require_vault_origin_match, require_vault_confirm, updated_at FROM bot_guardrails WHERE bot_slug = ?")
      .get(botSlug) as Record<string, unknown> | undefined;
    if (!row) return normalizeGuardrails(botSlug, {});
    return {
      botSlug: String(row.bot_slug),
      dailyTokenCap: typeof row.daily_token_cap === "number" ? row.daily_token_cap : null,
      monthlyUsdCap: typeof row.monthly_usd_cap === "number" ? row.monthly_usd_cap : null,
      requireVaultOriginMatch: Number(row.require_vault_origin_match ?? 1) !== 0,
      requireVaultConfirm: Number(row.require_vault_confirm ?? 0) !== 0,
      updatedAt: String(row.updated_at),
    };
  }

  function list(): BotGuardrails[] {
    const rows = db.raw
      .prepare("SELECT bot_slug, daily_token_cap, monthly_usd_cap, require_vault_origin_match, require_vault_confirm, updated_at FROM bot_guardrails ORDER BY bot_slug ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      botSlug: String(row.bot_slug),
      dailyTokenCap: typeof row.daily_token_cap === "number" ? row.daily_token_cap : null,
      monthlyUsdCap: typeof row.monthly_usd_cap === "number" ? row.monthly_usd_cap : null,
      requireVaultOriginMatch: Number(row.require_vault_origin_match ?? 1) !== 0,
      requireVaultConfirm: Number(row.require_vault_confirm ?? 0) !== 0,
      updatedAt: String(row.updated_at),
    }));
  }

  function set(botSlug: string, patch: unknown): BotGuardrails {
    const current = get(botSlug);
    const merged = normalizeGuardrails(botSlug, {
      ...current,
      ...(patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {}),
      updatedAt: new Date().toISOString(),
    });
    db.raw
      .prepare(
        "INSERT INTO bot_guardrails (bot_slug, daily_token_cap, monthly_usd_cap, require_vault_origin_match, require_vault_confirm, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(bot_slug) DO UPDATE SET daily_token_cap = excluded.daily_token_cap, monthly_usd_cap = excluded.monthly_usd_cap, require_vault_origin_match = excluded.require_vault_origin_match, require_vault_confirm = excluded.require_vault_confirm, updated_at = excluded.updated_at",
      )
      .run(
        merged.botSlug,
        merged.dailyTokenCap,
        merged.monthlyUsdCap,
        merged.requireVaultOriginMatch ? 1 : 0,
        merged.requireVaultConfirm ? 1 : 0,
        merged.updatedAt,
      );
    recordAudit?.({
      botSlug: merged.botSlug,
      action: "guardrails.updated",
      target: merged.botSlug,
      status: "ok",
      details: {
        dailyTokenCap: merged.dailyTokenCap,
        monthlyUsdCap: merged.monthlyUsdCap,
        requireVaultOriginMatch: merged.requireVaultOriginMatch,
        requireVaultConfirm: merged.requireVaultConfirm,
      },
    });
    events?.emit("guardrails", { botSlug: merged.botSlug });
    return merged;
  }

  function checkBudget(botSlug: string, usage: { todayTokens?: number; monthCostUsd?: number }): { allowed: boolean; reason?: string } {
    const policy = get(botSlug);
    if (policy.dailyTokenCap !== null && (usage.todayTokens ?? 0) >= policy.dailyTokenCap) {
      return {
        allowed: false,
        reason: `Daily token cap reached (${(usage.todayTokens ?? 0).toLocaleString()} / ${policy.dailyTokenCap.toLocaleString()} tokens). Raise it in Guardrails.`,
      };
    }
    if (policy.monthlyUsdCap !== null && (usage.monthCostUsd ?? 0) >= policy.monthlyUsdCap) {
      return {
        allowed: false,
        reason: `Monthly spend cap reached (\$${(usage.monthCostUsd ?? 0).toFixed(2)} / \$${policy.monthlyUsdCap.toFixed(2)}). Raise it in Guardrails.`,
      };
    }
    return { allowed: true };
  }

  return { get, list, set, checkBudget };
}

export type GuardrailsService = ReturnType<typeof createGuardrailsService>;

export function createGuardrailRoutes({
  guardrails,
  send,
  readBody,
  requireJson,
}: {
  guardrails: GuardrailsService;
  send: SendFn;
  readBody: (req: IncomingMessage, limit?: number) => Promise<any>;
  requireJson: (req: IncomingMessage) => void;
}) {
  const router = createRouter();
  const safe = (fn: (ctx: RouteContext) => Promise<unknown> | unknown) => async (ctx: RouteContext) => {
    try {
      return send(ctx.res, 200, await fn(ctx), { "cache-control": "no-store" });
    } catch (error) {
      const status = Number((error as { status?: number }).status) || 500;
      return send(ctx.res, status, { error: String((error as Error).message) });
    }
  };

  router.get("/api/guardrails", safe(() => ({ guardrails: guardrails.list() })));
  router.get(/^\/api\/guardrails\/([a-z0-9-]+)$/, safe(({ match }) => guardrails.get(match![1])));
  router.put(/^\/api\/guardrails\/([a-z0-9-]+)$/, safe(async ({ req, match }) => {
    requireJson(req);
    const body = (await readBody(req, 16 * 1024)) as Record<string, unknown>;
    return guardrails.set(match![1], body);
  }));

  return { handle: router.handle };
}
