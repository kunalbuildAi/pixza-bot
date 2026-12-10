import type { IncomingMessage } from "node:http";
import type { ExtraChannelId } from "../../shared/phase4.mts";
import type { ExtraChannelsManager } from "../channels/extra.mts";
import type { WhatsAppChannel } from "../channels/whatsapp.mts";
import { createRouter, type RouteContext, type SendFn } from "./router.mts";

export function createChannelRoutes({
  whatsapp,
  extras,
  send,
  readBody,
  requireJson,
}: {
  whatsapp: WhatsAppChannel;
  extras?: ExtraChannelsManager;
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
        error: status === 500 ? "Channel request failed." : String((error as Error).message),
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

  router.get("/api/channels/whatsapp/status", safe(() => whatsapp.status()));

  router.put("/api/channels/whatsapp/config", safe(async ({ req }) => {
    const body = await jsonBody(req);
    return whatsapp.configure({
      ...(body.mode === "personal" || body.mode === "dedicated" ? { mode: body.mode } : {}),
      ...("defaultBotSlug" in body ? { defaultBotSlug: typeof body.defaultBotSlug === "string" ? body.defaultBotSlug : null } : {}),
    });
  }));

  router.post("/api/channels/whatsapp/pair", safe(async ({ req }) => {
    const body = await jsonBody(req);
    const method = body.method === "code" ? "code" : "qr";
    const phoneNumber = typeof body.phoneNumber === "string" ? body.phoneNumber : undefined;
    return whatsapp.pair({ method, phoneNumber });
  }));

  router.post("/api/channels/whatsapp/approve", safe(async ({ req }) => {
    const body = await jsonBody(req);
    return whatsapp.approve({
      senderId: String(body.senderId ?? ""),
      code: String(body.code ?? ""),
      botSlug: typeof body.botSlug === "string" ? body.botSlug : null,
    });
  }));

  router.delete("/api/channels/whatsapp/allowlist", safe(({ url }) => {
    const senderId = url.searchParams.get("senderId") ?? "";
    return { removed: whatsapp.deny(senderId) };
  }));

  router.delete("/api/channels/whatsapp", safe(async () => {
    await whatsapp.unlink();
    return { ok: true };
  }));

  router.get("/api/channels/extras", safe(() => ({ channels: extras?.listStates() ?? [] })));

  router.put(/^\/api\/channels\/(telegram|slack|discord)$/, safe(async ({ req, match }) => {
    if (!extras) throw Object.assign(new Error("Extra channels unavailable."), { status: 503 });
    const id = match![1] as ExtraChannelId;
    const body = await jsonBody(req);
    return {
      channels: await extras.configure(id, {
        ...(typeof body.token === "string" ? { token: body.token } : {}),
        ...(typeof body.webhookUrl === "string" ? { webhookUrl: body.webhookUrl } : {}),
        ...("defaultBotSlug" in body ? { defaultBotSlug: typeof body.defaultBotSlug === "string" ? body.defaultBotSlug : null } : {}),
        ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      }),
    };
  }));

  router.delete(/^\/api\/channels\/(telegram|slack|discord)$/, safe(async ({ match }) => {
    if (!extras) return { channels: [] };
    return { channels: await extras.disconnect(match![1] as ExtraChannelId) };
  }));

  return { handle: router.handle };
}
