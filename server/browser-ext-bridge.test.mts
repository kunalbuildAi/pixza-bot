import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";
import { createBrowserExtBridge, createBrowserExtTools } from "./browser-ext-bridge.mts";
import { createDatabase } from "./db.mts";
import { createBrowserExtRoutes } from "./routes/browser-ext.mts";
import type { ToolResult } from "./vault-mcp.mts";

function createFakeVault(items: Record<string, any>) {
  return {
    get: async (id: string) => items[id] ?? null,
  } as any;
}

async function startHarness(t: any, opts: { vaultItems?: Record<string, any>; approvalTimeoutMs?: number } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "threebot-ext-"));
  const db = createDatabase(path.join(dir, "threebot.db"));
  const audits: Array<{ action: string; target?: string; status?: string }> = [];
  const emitted: string[] = [];
  const sentMessages: Array<{ botSlug: string; text: string }> = [];

  const bridge = createBrowserExtBridge({
    db,
    vault: createFakeVault(opts.vaultItems ?? {}),
    events: { emit: (ev: string) => emitted.push(ev) } as any,
    recordAudit: (entry) => audits.push({ action: entry.action, target: entry.target ?? undefined, status: entry.status ?? undefined }),
    listBotsSummary: async () => [{ slug: "alpha", name: "Alpha Bot", label: "Helper", mainThreadId: "t-alpha" }],
    sendBotMessage: async ({ botSlug, text }) => {
      sentMessages.push({ botSlug, text });
      return { ok: true, messageId: "m-1" };
    },
    rpcTimeoutMs: 2000,
    approvalTimeoutMs: opts.approvalTimeoutMs ?? 2000,
  });

  const routes = createBrowserExtRoutes({
    bridge,
    send: (res, status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    },
    readBody: async (req) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    },
    requireJson: () => {},
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    if (await routes.handle(req, res, url)) return;
    res.writeHead(404).end();
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    if (url.pathname === "/api/browser-ext/ws") {
      bridge.handleUpgrade(req, socket as any, head, url);
      return;
    }
    socket.destroy();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/api/browser-ext/ws`;

  t.after(async () => {
    bridge.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    try { db.close(); } catch {}
    rmSync(dir, { recursive: true, force: true });
  });

  return { db, bridge, audits, emitted, sentMessages, origin, wsUrl };
}

test("browser extension rejects unauthenticated WS upgrade and handles pairing token lifecycle", async (t) => {
  const { db, bridge, origin, wsUrl } = await startHarness(t);

  // Unauthenticated WS fails with 401
  await assert.rejects(
    () =>
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${wsUrl}?token=invalid`);
        ws.once("open", () => { ws.close(); resolve(); });
        ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
        ws.once("error", reject);
      }),
    /HTTP 401/,
  );

  // Create pairing token via HTTP route -> stored hashed in SQLite
  const createRes = await fetch(`${origin}/api/browser-ext/tokens`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ label: "Work Chrome" }),
  });
  assert.equal(createRes.status, 200);
  const created = await createRes.json() as { id: string; token: string; label: string };
  assert.ok(created.token.startsWith("tb_ext_"));
  assert.equal(created.label, "Work Chrome");

  const row = db.raw.prepare("SELECT token_hash FROM browser_ext_tokens WHERE id = ?").get(created.id) as { token_hash: string };
  assert.notEqual(row.token_hash, created.token);
  assert.equal(row.token_hash.length, 64);

  // Connect authenticated extension WS
  const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(created.token)}`);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  assert.equal(bridge.status().connected, true);

  // Revoke token closes client and prevents reconnect
  const delRes = await fetch(`${origin}/api/browser-ext/tokens/${created.id}`, { method: "DELETE" });
  assert.equal(delRes.status, 200);
  assert.equal(((await delRes.json()) as { removed: boolean }).removed, true);
  await new Promise<void>((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once("close", () => resolve());
  });
  assert.equal(bridge.status().connected, false);
});

test("browser extension RPC, per-origin approvals, Vault fillSecret, and sidepanel requests", async (t) => {
  const { bridge, audits, sentMessages, origin, wsUrl } = await startHarness(t, {
    vaultItems: {
      "login-github": {
        id: "login-github",
        type: "login",
        title: "GitHub Login",
        website: "https://github.com/login",
        username: "octocat",
        password: "super-secret-password-999",
      },
    },
  });

  const { token } = bridge.createToken("Test Browser");
  const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  t.after(() => { try { ws.close(); } catch {} });

  let currentTabs = [
    { tabId: 10, windowId: 1, title: "GitHub", url: "https://github.com/login", active: true, grouped: true },
    { tabId: 20, windowId: 1, title: "Example", url: "https://example.com/", active: false, grouped: false },
  ];
  const recordedActions: any[] = [];
  const approvalEvents: any[] = [];

  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === "approval.requested") {
      approvalEvents.push(msg.approval);
    } else if (msg.type === "rpc") {
      if (msg.method === "tabs.list") {
        ws.send(JSON.stringify({ type: "rpc.result", id: msg.id, ok: true, result: { tabs: currentTabs } }));
      } else if (msg.method === "page.read") {
        ws.send(JSON.stringify({
          type: "rpc.result",
          id: msg.id,
          ok: true,
          result: {
            tabId: msg.params.tabId,
            url: "https://github.com/login",
            title: "GitHub",
            textPreview: "Sign in to GitHub",
            selection: "",
            elements: [{ ref: "e1", tag: "input", type: "password", label: "Password" }],
          },
        }));
      } else if (msg.method === "page.act") {
        recordedActions.push(msg.params);
        ws.send(JSON.stringify({ type: "rpc.result", id: msg.id, ok: true, result: { ok: true, action: msg.params.action } }));
      }
    }
  });

  ws.send(JSON.stringify({ type: "tabs", tabs: currentTabs }));
  await new Promise((r) => setTimeout(r, 30));

  const tools = createBrowserExtTools(bridge);
  const dummyCtx = {} as any;
  const tabsRes = (await tools.call("browser_ext_list_tabs", {}, dummyCtx)) as ToolResult;
  assert.equal(tabsRes.isError, undefined);
  assert.match(tabsRes.content[0].text, /https:\/\/github\.com\/login/);

  // 1. First readPage on github.com triggers approval prompt -> approve "allow"
  const readPromise = bridge.readPage(10);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(approvalEvents.length, 1);
  assert.equal(approvalEvents[0].origin, "https://github.com");

  const approveRes = await fetch(`${origin}/api/browser-ext/approvals/${approvalEvents[0].id}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "allow" }),
  });
  assert.equal(approveRes.status, 200);
  const snapshot = await readPromise;
  assert.equal(snapshot.textPreview, "Sign in to GitHub");
  assert.equal(bridge.listPermissions()[0]?.origin, "https://github.com");

  // 2. Deny example.com via HTTP permission PUT -> readPage(20) blocked with 403
  const denyRes = await fetch(`${origin}/api/browser-ext/permissions`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ origin: "https://example.com/path", decision: "deny" }),
  });
  assert.equal(denyRes.status, 200);
  await assert.rejects(() => bridge.readPage(20), /blocked by browser permissions/);

  // 3. fillSecret refuses mismatched site (tab 20 on example.com for github login)
  await assert.rejects(
    () => bridge.fillSecret({ loginId: "login-github", field: "password", tabId: 20 }),
    /does not match https:\/\/example\.com/,
  );

  // 4. fillSecret succeeds on matching tab 10 without returning secret in MCP tool text
  const fillRes = (await tools.call("browser_ext_fill_secret", { loginId: "login-github", field: "password", tabId: 10 }, dummyCtx)) as ToolResult;
  assert.equal(fillRes.isError, undefined);
  assert.equal(fillRes.content[0].text.includes("super-secret-password-999"), false);
  assert.match(fillRes.content[0].text, /"filled":true/);
  assert.equal(recordedActions.at(-1)?.action, "fill_secret");
  assert.equal(recordedActions.at(-1)?.value, "super-secret-password-999");
  assert.ok(audits.some((a) => a.action === "browser_ext.vault_fill_password"));

  // 5. Sidepanel request lists bots and sends chat message
  const sidepanelPromise = new Promise<any>((resolve) => {
    const onMsg = (raw: any) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "sidepanel.response" && msg.id === "sp-1") {
        ws.off("message", onMsg);
        resolve(msg);
      }
    };
    ws.on("message", onMsg);
  });
  ws.send(JSON.stringify({ type: "sidepanel.request", id: "sp-1", method: "chat.send", params: { botSlug: "alpha", text: "Summarize page" } }));
  const spRes = await sidepanelPromise;
  assert.equal(spRes.ok, true);
  assert.deepEqual(sentMessages, [{ botSlug: "alpha", text: "Summarize page" }]);
});
