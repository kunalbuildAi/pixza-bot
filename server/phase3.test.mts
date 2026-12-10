import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createWhatsAppChannel, type WhatsAppDriverCallbacks } from "./channels/whatsapp.mts";
import { createDatabase } from "./db.mts";
import { classifyFailoverError, createModelFailover } from "./model-failover.mts";
import { createChannelRoutes } from "./routes/channels.mts";
import { createFailoverRoutes } from "./routes/failover.mts";
import { createTaskQueueRoutes } from "./routes/task-queue.mts";
import { createTaskQueue } from "./task-queue.mts";

function makeJsonHelpers() {
  return {
    send: (res: http.ServerResponse, status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    },
    readBody: async (req: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    },
    requireJson: () => {},
  };
}

test("model-failover classifies errors, cools down failing target, switches model, and respects maxSwitchesPerTurn", async (t) => {
  assert.equal(classifyFailoverError("HTTP 429 Too Many Requests"), "rate_limit");
  assert.equal(classifyFailoverError("insufficient_quota on account"), "quota");
  assert.equal(classifyFailoverError("Request timed out (ETIMEDOUT)"), "timeout");
  assert.equal(classifyFailoverError("503 Service Unavailable"), "server_error");
  assert.equal(classifyFailoverError("User cancelled request"), null);

  let clock = 1_000_000;
  let storedPolicy: any = {
    enabled: true,
    chain: [
      { provider: "openai", modelId: "gpt-5.4" },
      { provider: "anthropic", modelId: "claude-sonnet-4" },
      { provider: "google", modelId: "gemini-2.5-pro" },
    ],
    retryOn: ["rate_limit", "quota", "timeout", "server_error"],
    cooldownMs: 60_000,
    maxSwitchesPerTurn: 2,
  };

  const switches: Array<{ threadId: string; target: any }> = [];
  const continuations: Array<{ threadId: string; prompt: string }> = [];
  const emitted: string[] = [];

  const failover = createModelFailover({
    getGlobalPolicy: () => storedPolicy,
    switchThreadModel: async (threadId, target) => { switches.push({ threadId, target }); },
    dispatchContinuation: async (threadId, prompt) => { continuations.push({ threadId, prompt }); },
    events: { emit: (ev: string) => emitted.push(ev) } as any,
    now: () => clock,
  });

  // 1st failure on gpt-5.4 -> switches to claude-sonnet-4 and cools down gpt-5.4
  const r1 = await failover.observeTurnFailure({
    threadId: "t-1",
    runId: "r-1",
    botSlug: "alpha",
    currentModel: { provider: "openai", modelId: "gpt-5.4" },
    errorText: "429 rate limit exceeded",
  });
  assert.equal(r1.switched, true);
  assert.equal(r1.to?.modelId, "claude-sonnet-4");
  assert.equal(switches.length, 1);
  assert.match(continuations[0].prompt, /claude-sonnet-4.*rate limit/);

  // 2nd failure on same turn with claude-sonnet-4 -> skips cooled gpt-5.4 -> picks gemini-2.5-pro
  const r2 = await failover.observeTurnFailure({
    threadId: "t-1",
    runId: "r-1",
    botSlug: "alpha",
    currentModel: { provider: "anthropic", modelId: "claude-sonnet-4" },
    errorText: "503 Service Unavailable",
  });
  assert.equal(r2.switched, true);
  assert.equal(r2.to?.modelId, "gemini-2.5-pro");

  // 3rd failure on same turn -> blocked by maxSwitchesPerTurn (2)
  const r3 = await failover.observeTurnFailure({
    threadId: "t-1",
    runId: "r-1",
    botSlug: "alpha",
    currentModel: { provider: "google", modelId: "gemini-2.5-pro" },
    errorText: "ETIMEDOUT",
  });
  assert.equal(r3.switched, false);
  assert.match(r3.detail ?? "", /maxSwitchesPerTurn/);

  // HTTP routes test
  const helpers = makeJsonHelpers();
  const routes = createFailoverRoutes({
    failover,
    getSettings: async () => ({ failover: storedPolicy }),
    saveFailoverPolicy: async (p) => { storedPolicy = p; },
    ...helpers,
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    if (await routes.handle(req, res, url)) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const getRes = await fetch(`${origin}/api/failover`);
  assert.equal(getRes.status, 200);
  const st = (await getRes.json()) as { recent: any[]; cooldowns: any[] };
  assert.equal(st.recent.length, 2);
  assert.equal(st.cooldowns.length, 2);

  await fetch(`${origin}/api/failover/clear-cooldowns`, { method: "POST" });
  const afterClear = (await (await fetch(`${origin}/api/failover`)).json()) as { cooldowns: any[] };
  assert.equal(afterClear.cooldowns.length, 0);
});

test("task-queue serializes per bot and supports pause, resume, move, reassign, cancel via SQLite & HTTP", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "threebot-tq-"));
  const db = createDatabase(path.join(dir, "threebot.db"));

  const resolvers: Record<string, () => void> = {};
  const dispatched: Array<{ id: string; botSlug: string; prompt: string }> = [];
  const queue = createTaskQueue({
    db,
    dispatchTask: async (item) => {
      dispatched.push({ id: item.id, botSlug: item.botSlug, prompt: item.prompt });
      await new Promise<void>((resolve) => { resolvers[item.id] = resolve; });
    },
  });

  const helpers = makeJsonHelpers();
  const routes = createTaskQueueRoutes({ queue, ...helpers });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    if (await routes.handle(req, res, url)) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const r of Object.values(resolvers)) r();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    try { db.close(); } catch {}
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Enqueue 3 tasks for bot 'alpha' -> 1 starts running immediately, 2 & 3 stay queued
  const t1 = queue.enqueue({ botSlug: "alpha", prompt: "Task 1" });
  const t2 = queue.enqueue({ botSlug: "alpha", prompt: "Task 2" });
  const t3 = queue.enqueue({ botSlug: "alpha", prompt: "Task 3" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(queue.get(t1.id)?.status, "running");
  assert.equal(queue.get(t2.id)?.status, "queued");
  assert.equal(dispatched.length, 1);

  // Move t3 up ahead of t2 and pause t2 via HTTP
  await fetch(`${origin}/api/queue/${t3.id}/move`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ direction: "up" }),
  });
  await fetch(`${origin}/api/queue/${t2.id}/pause`, { method: "POST" });
  assert.equal(queue.get(t2.id)?.status, "paused");

  // Reassign t2 to 'beta' and resume -> runs immediately on 'beta'!
  await fetch(`${origin}/api/queue/${t2.id}/reassign`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ botSlug: "beta" }),
  });
  await fetch(`${origin}/api/queue/${t2.id}/resume`, { method: "POST" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(queue.get(t2.id)?.status, "running");

  // Finish t1 -> t3 auto-drains on alpha
  resolvers[t1.id]();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(queue.get(t1.id)?.status, "done");
  assert.equal(queue.get(t3.id)?.status, "running");

  // Cancel t3 via HTTP DELETE
  const delRes = await fetch(`${origin}/api/queue/${t3.id}`, { method: "DELETE" });
  assert.equal(delRes.status, 200);
  assert.equal(queue.get(t3.id)?.status, "canceled");
  resolvers[t2.id]?.();
});

test("whatsapp channel handles pairing, dedicated 6-digit approval, and @bot routing", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "threebot-wa-"));
  const db = createDatabase(path.join(dir, "threebot.db"));

  let driverCallbacks: WhatsAppDriverCallbacks | null = null;
  const outbound: Array<{ jid: string; text: string }> = [];
  const routed: Array<{ botSlug: string; text: string }> = [];

  const whatsapp = createWhatsAppChannel({
    db,
    appDir: dir,
    botExists: (slug) => slug === "alpha" || slug === "coder",
    routeToBot: async ({ botSlug, text }) => {
      routed.push({ botSlug, text });
      return { reply: `Routed to ${botSlug}` };
    },
    driverFactory: () => ({
      async start({ method, callbacks }) {
        driverCallbacks = callbacks;
        if (method === "qr") callbacks.onQr("WA_QR_DATA_URL");
        else callbacks.onPairingCode("1234-5678");
        callbacks.onConnected("15559990000");
      },
      async stop() {},
      async sendText(jid, text) {
        outbound.push({ jid, text });
      },
    }),
  });

  const helpers = makeJsonHelpers();
  const routes = createChannelRoutes({ whatsapp, ...helpers });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    if (await routes.handle(req, res, url)) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await whatsapp.stop();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    try { db.close(); } catch {}
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Configure dedicated mode + default bot 'alpha'
  await fetch(`${origin}/api/channels/whatsapp/config`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "dedicated", defaultBotSlug: "alpha" }),
  });

  // Pair via QR
  const pairRes = await fetch(`${origin}/api/channels/whatsapp/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method: "qr" }),
  });
  assert.equal(pairRes.status, 200);
  assert.equal(whatsapp.status().linked, true);

  // Unknown sender -> blocked & receives 6-digit pairing code
  assert.ok(driverCallbacks);
  const res1 = await whatsapp.handleInbound({
    senderId: "15550001111@s.whatsapp.net",
    senderName: "Alex",
    text: "hello there",
    receivedAt: "2026-12-09T00:00:00Z",
  });
  assert.equal(res1.handled, false);
  assert.match(res1.pendingCode ?? "", /^\d{6}$/);
  assert.match(outbound.at(-1)?.text ?? "", new RegExp(res1.pendingCode!));

  // Approve via HTTP with wrong code -> 400
  const badApprove = await fetch(`${origin}/api/channels/whatsapp/approve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ senderId: "15550001111@s.whatsapp.net", code: "000000" }),
  });
  assert.equal(badApprove.status, 400);

  // Approve via HTTP with exact code
  const okApprove = await fetch(`${origin}/api/channels/whatsapp/approve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ senderId: "15550001111@s.whatsapp.net", code: res1.pendingCode, botSlug: "alpha" }),
  });
  assert.equal(okApprove.status, 200);

  // Now inbound message routes with @coder override
  const res2 = await whatsapp.handleInbound({
    senderId: "15550001111@s.whatsapp.net",
    senderName: "Alex",
    text: "@coder fix tests",
    receivedAt: "2026-12-09T00:00:10Z",
  });
  assert.equal(res2.handled, true);
  assert.deepEqual(routed, [{ botSlug: "coder", text: "fix tests" }]);
  assert.equal(outbound.at(-1)?.text, "Routed to coder");
});
