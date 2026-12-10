// Marketplace routes: /api/marketplace*. Secrets are accepted on install/update and never returned.
import type { IncomingMessage } from "node:http";
import type { MarketplaceCategory, MarketplaceKind } from "../../shared/marketplace.mts";
import type { MarketplaceService } from "../marketplace.mts";
import type { EventStream } from "./events.mts";
import { createRouter, type RouteContext, type SendFn } from "./router.mts";

const ID = "([a-z0-9][a-z0-9-]{0,63})";
const KINDS = new Set(["all", "agent", "plugin", "skill"]);
const CATEGORIES = new Set(["all", "data-analytics", "design", "coding", "productivity", "documents", "research", "automation", "other"]);

export function createMarketplaceRoutes({
  marketplace,
  events,
  send,
  readBody,
  requireJson,
}: {
  marketplace: MarketplaceService;
  events: EventStream;
  send: SendFn;
  readBody: (req: IncomingMessage, limit?: number) => Promise<any>;
  requireJson: (req: IncomingMessage) => void;
}) {
  const router = createRouter();
  const safe = (handler: (ctx: RouteContext) => Promise<unknown>) => async (ctx: RouteContext) => {
    try {
      return send(ctx.res, 200, await handler(ctx), { "cache-control": "no-store" });
    } catch (error) {
      const status = Number((error as { status?: number }).status) || 500;
      return send(ctx.res, status, {
        error: status === 500 ? "Marketplace request failed." : String((error as Error).message),
      });
    }
  };

  const jsonBody = async (req: IncomingMessage) => {
    requireJson(req);
    const value = await readBody(req, 256 * 1024);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw Object.assign(new Error("Send a JSON object."), { status: 400 });
    }
    return value as Record<string, unknown>;
  };

  const emitChanged = (id: string, kind?: MarketplaceKind) => {
    events.emit("marketplace", { action: "changed", id });
    if (kind === "plugin") events.emit("mcp", { action: "changed", scope: "marketplace" });
  };

  router.get("/api/marketplace", safe(async ({ url }) => {
    const rawKind = url.searchParams.get("kind") ?? "all";
    const rawCat = url.searchParams.get("category") ?? "all";
    const kind = (KINDS.has(rawKind) ? rawKind : "all") as MarketplaceKind | "all";
    const category = (CATEGORIES.has(rawCat) ? rawCat : "all") as MarketplaceCategory | "all";
    const q = url.searchParams.get("q") ?? "";
    const installedOnly = url.searchParams.get("installed") === "1" || url.searchParams.get("installed") === "true";
    return marketplace.list({ kind, category, q, installedOnly });
  }));

  router.post("/api/marketplace/custom", safe(async ({ req }) => {
    const entry = await marketplace.addCustomEntry(await jsonBody(req));
    emitChanged(entry.id, entry.kind);
    return { entry };
  }));

  router.get(new RegExp(`^/api/marketplace/${ID}$`), safe(async ({ match }) => {
    const item = await marketplace.get(match![1]);
    if (!item) throw Object.assign(new Error("Marketplace item not found."), { status: 404 });
    return { item };
  }));

  router.post(new RegExp(`^/api/marketplace/${ID}/install$`), safe(async ({ req, match }) => {
    const body = await jsonBody(req);
    const result = await marketplace.install(match![1], {
      scope: typeof body.scope === "string" ? body.scope : undefined,
      config: body.config && typeof body.config === "object" && !Array.isArray(body.config) ? body.config as Record<string, unknown> : undefined,
      secrets: body.secrets && typeof body.secrets === "object" && !Array.isArray(body.secrets) ? body.secrets as Record<string, unknown> : undefined,
      botName: typeof body.botName === "string" ? body.botName : undefined,
    });
    emitChanged(result.item.id, result.item.kind);
    return result;
  }));

  router.patch(new RegExp(`^/api/marketplace/${ID}$`), safe(async ({ req, match }) => {
    const body = await jsonBody(req);
    const scope = typeof body.scope === "string" ? body.scope : "global";
    const result = await marketplace.update(match![1], scope, {
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      config: body.config && typeof body.config === "object" && !Array.isArray(body.config) ? body.config as Record<string, unknown> : undefined,
      secrets: body.secrets && typeof body.secrets === "object" && !Array.isArray(body.secrets) ? body.secrets as Record<string, unknown> : undefined,
    });
    emitChanged(result.item.id, result.item.kind);
    return result;
  }));

  router.delete(new RegExp(`^/api/marketplace/${ID}$`), safe(async ({ url, match }) => {
    const scope = url.searchParams.get("scope") ?? "global";
    const result = await marketplace.uninstall(match![1], scope);
    emitChanged(match![1], result.item?.kind);
    return result;
  }));

  return { handle: router.handle };
}
