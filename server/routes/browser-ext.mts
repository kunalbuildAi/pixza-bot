// Chrome browser extension routes: /api/browser-ext/*
import type { IncomingMessage } from "node:http";
import type { BrowserExtBridge } from "../browser-ext-bridge.mts";
import { createRouter, type RouteContext, type SendFn } from "./router.mts";

export function createBrowserExtRoutes({
  bridge,
  send,
  readBody,
  requireJson,
}: {
  bridge: BrowserExtBridge;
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
        error: status === 500 ? "Browser extension request failed." : String((error as Error).message),
      });
    }
  };
  const jsonBody = async (req: IncomingMessage) => {
    requireJson(req);
    const body = await readBody(req, 32 * 1024);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw Object.assign(new Error("Send a JSON object."), { status: 400 });
    }
    return body as Record<string, unknown>;
  };

  router.get("/api/browser-ext/status", safe(() => bridge.status()));

  router.post("/api/browser-ext/tokens", safe(async ({ req }) => {
    const body = await jsonBody(req);
    return bridge.createToken(typeof body.label === "string" ? body.label : "Chrome Extension");
  }));

  router.delete(/^\/api\/browser-ext\/tokens\/([a-zA-Z0-9_-]{1,64})$/, safe(({ match }) => {
    return { removed: bridge.revokeToken(match![1]) };
  }));

  router.put("/api/browser-ext/permissions", safe(async ({ req }) => {
    const body = await jsonBody(req);
    const origin = String(body.origin ?? "");
    const decision = body.decision === "deny" ? "deny" : body.decision === "allow" ? "allow" : null;
    if (!decision) throw Object.assign(new Error("Decision must be 'allow' or 'deny'."), { status: 400 });
    return { permission: bridge.setPermission(origin, decision) };
  }));

  router.delete("/api/browser-ext/permissions", safe(({ url }) => {
    const origin = url.searchParams.get("origin") ?? "";
    return { removed: bridge.deletePermission(origin) };
  }));

  router.post(/^\/api\/browser-ext\/approvals\/([a-zA-Z0-9_-]{1,64})$/, safe(async ({ req, match }) => {
    const body = await jsonBody(req);
    const decision = body.decision;
    if (decision !== "allow" && decision !== "once" && decision !== "deny") {
      throw Object.assign(new Error("Decision must be 'allow', 'once', or 'deny'."), { status: 400 });
    }
    const ok = bridge.resolveApproval(match![1], decision);
    if (!ok) throw Object.assign(new Error("Approval request not found or expired."), { status: 404 });
    return { ok: true };
  }));

  return { handle: router.handle };
}
