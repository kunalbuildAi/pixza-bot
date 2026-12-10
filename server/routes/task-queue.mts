import type { IncomingMessage } from "node:http";
import type { TaskQueueStatus } from "../../shared/phase3.mts";
import type { TaskQueue } from "../task-queue.mts";
import { createRouter, type RouteContext, type SendFn } from "./router.mts";

const VALID_STATUSES = new Set(["queued", "running", "paused", "done", "failed", "canceled", "active"]);

export function createTaskQueueRoutes({
  queue,
  send,
  readBody,
  requireJson,
}: {
  queue: TaskQueue;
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
        error: status === 500 ? "Task queue request failed." : String((error as Error).message),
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

  router.get("/api/queue", safe(({ url }) => {
    const botSlug = url.searchParams.get("botSlug") || undefined;
    const rawStatus = url.searchParams.get("status");
    const status = rawStatus && VALID_STATUSES.has(rawStatus) ? (rawStatus as TaskQueueStatus | "active") : undefined;
    return { items: queue.list({ botSlug, status }) };
  }));

  router.post("/api/queue", safe(async ({ req }) => {
    const body = await jsonBody(req);
    const item = queue.enqueue({
      botSlug: String(body.botSlug ?? ""),
      prompt: String(body.prompt ?? ""),
      roomId: typeof body.roomId === "string" ? body.roomId : null,
      priority: typeof body.priority === "number" ? body.priority : undefined,
    });
    return { item };
  }));

  router.post(/^\/api\/queue\/([a-zA-Z0-9_-]{1,64})\/pause$/, safe(({ match }) => ({ item: queue.pause(match![1]) })));
  router.post(/^\/api\/queue\/([a-zA-Z0-9_-]{1,64})\/resume$/, safe(({ match }) => ({ item: queue.resume(match![1]) })));
  router.post(/^\/api\/queue\/([a-zA-Z0-9_-]{1,64})\/move$/, safe(async ({ req, match }) => {
    const body = await jsonBody(req);
    const direction = body.direction === "down" ? "down" : body.direction === "up" ? "up" : null;
    if (!direction) throw Object.assign(new Error("direction must be 'up' or 'down'."), { status: 400 });
    return { item: queue.move(match![1], direction) };
  }));
  router.post(/^\/api\/queue\/([a-zA-Z0-9_-]{1,64})\/reassign$/, safe(async ({ req, match }) => {
    const body = await jsonBody(req);
    return { item: queue.reassign(match![1], String(body.botSlug ?? "")) };
  }));
  router.delete(/^\/api\/queue\/([a-zA-Z0-9_-]{1,64})$/, safe(({ match }) => ({ item: queue.cancel(match![1]) })));

  return { handle: router.handle };
}
