import type { IncomingMessage } from "node:http";
import { normalizeFailoverPolicy, type FailoverPolicy } from "../../shared/phase3.mts";
import type { ModelFailover } from "../model-failover.mts";
import { createRouter, type RouteContext, type SendFn } from "./router.mts";

export function createFailoverRoutes({
  failover,
  getSettings,
  saveFailoverPolicy,
  send,
  readBody,
  requireJson,
}: {
  failover: ModelFailover;
  getSettings: () => Promise<{ failover?: unknown }>;
  saveFailoverPolicy: (policy: FailoverPolicy) => Promise<void>;
  send: SendFn;
  readBody: (req: IncomingMessage, limit?: number) => Promise<any>;
  requireJson: (req: IncomingMessage) => void;
}) {
  const router = createRouter();
  const safe = (handler: (ctx: RouteContext) => Promise<unknown> | unknown) => async (ctx: RouteContext) => {
    try {
      return send(ctx.res, 200, await handler(ctx), { "cache-control": "no-store" });
    } catch (error) {
      const status = Number((error as { status?: number }).status) || 500;
      return send(ctx.res, status, {
        error: status === 500 ? "Model failover request failed." : String((error as Error).message),
      });
    }
  };
  const jsonBody = async (req: IncomingMessage) => {
    requireJson(req);
    const body = await readBody(req, 64 * 1024);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw Object.assign(new Error("Send a JSON object."), { status: 400 });
    }
    return body as Record<string, unknown>;
  };

  router.get("/api/failover", safe(async () => {
    const settings = await getSettings();
    const st = await failover.status();
    return { ...st, policy: normalizeFailoverPolicy(settings.failover) };
  }));

  router.put("/api/failover", safe(async ({ req }) => {
    const body = await jsonBody(req);
    const policy = normalizeFailoverPolicy(body.policy ?? body);
    await saveFailoverPolicy(policy);
    return { policy };
  }));

  router.post("/api/failover/clear-cooldowns", safe(() => {
    failover.clearCooldown();
    return { ok: true };
  }));

  return { handle: router.handle };
}
