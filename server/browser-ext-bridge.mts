// Chrome side-panel browser extension bridge: pairing tokens, WebSocket RPC, per-origin permissions, and MCP tools.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import {
  extractHttpOrigin,
  isValidNavigableUrl,
  type BrowserExtAction,
  type BrowserExtPendingApproval,
  type BrowserExtSnapshot,
  type BrowserExtTab,
  type BrowserExtTokenView,
  type BrowserSiteDecision,
  type BrowserSitePermission,
} from "../shared/browser-ext.mts";
import type { AuditInput, ThreebotDb } from "./db.mts";
import type { EventStream } from "./routes/events.mts";
import { matchesSite, type Vault } from "./vault.mts";
import type { ExtraTools, ToolResult } from "./vault-mcp.mts";
import { MAX_WS_PAYLOAD } from "./ws-limits.mts";

const DEFAULT_RPC_TIMEOUT_MS = 15_000;
const DEFAULT_APPROVAL_TIMEOUT_MS = 60_000;
const TOKEN_PREFIX = "tb_ext_";

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });
const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

type PendingRpc = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type PendingApprovalEntry = BrowserExtPendingApproval & {
  resolve: (decision: BrowserSiteDecision) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type ExtensionClient = {
  id: string;
  tokenId: string;
  ws: WebSocket;
  tabs: BrowserExtTab[];
  connectedAt: string;
};

export function createBrowserExtBridge({
  db,
  vault,
  events,
  recordAudit,
  listBotsSummary,
  sendBotMessage,
  rpcTimeoutMs = DEFAULT_RPC_TIMEOUT_MS,
  approvalTimeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS,
}: {
  db: ThreebotDb;
  vault: Vault;
  events?: EventStream;
  recordAudit?: (entry: AuditInput) => void;
  listBotsSummary?: () => Promise<Array<{ slug: string; name: string; label: string; mainThreadId: string | null }>>;
  sendBotMessage?: (opts: { botSlug: string; text: string }) => Promise<{ ok: boolean; messageId?: string; error?: string }>;
  rpcTimeoutMs?: number;
  approvalTimeoutMs?: number;
}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD });
  const clients = new Map<string, ExtensionClient>();
  const pendingRpc = new Map<string, PendingRpc>();
  const pendingApprovals = new Map<string, PendingApprovalEntry>();

  const emitChange = (reason: string) => {
    events?.emit("browser-ext", { reason });
  };

  function broadcast(payload: Record<string, unknown>) {
    const raw = JSON.stringify(payload);
    for (const client of clients.values()) {
      if (client.ws.readyState === WebSocket.OPEN) {
        try { client.ws.send(raw); } catch { /* closing */ }
      }
    }
  }

  function createToken(label = "Chrome Extension"): BrowserExtTokenView & { token: string } {
    const cleanLabel = String(label || "Chrome Extension").trim().slice(0, 80) || "Chrome Extension";
    const id = randomUUID().slice(0, 12);
    const token = TOKEN_PREFIX + randomBytes(24).toString("base64url");
    const createdAt = new Date().toISOString();
    db.raw
      .prepare("INSERT INTO browser_ext_tokens (id, label, token_hash, created_at, last_used_at) VALUES (?, ?, ?, ?, NULL)")
      .run(id, cleanLabel, sha256(token), createdAt);
    recordAudit?.({ action: "browser_ext.token.create", target: id, status: "ok" });
    emitChange("tokens");
    return { id, label: cleanLabel, token, createdAt, lastUsedAt: null };
  }

  function listTokens(): BrowserExtTokenView[] {
    const rows = db.raw
      .prepare("SELECT id, label, created_at, last_used_at FROM browser_ext_tokens ORDER BY created_at DESC")
      .all() as Array<{ id: string; label: string; created_at: string; last_used_at: string | null }>;
    return rows.map((row) => ({
      id: row.id,
      label: row.label,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    }));
  }

  function revokeToken(id: string): boolean {
    const res = db.raw.prepare("DELETE FROM browser_ext_tokens WHERE id = ?").run(id);
    if (res.changes > 0) {
      for (const client of clients.values()) {
        if (client.tokenId === id) {
          try { client.ws.close(4401, "Token revoked"); } catch {}
          clients.delete(client.id);
        }
      }
      recordAudit?.({ action: "browser_ext.token.revoke", target: id, status: "ok" });
      emitChange("tokens");
      return true;
    }
    return false;
  }

  function verifyToken(rawToken: string): { id: string; label: string } | null {
    const token = rawToken.trim();
    if (!token.startsWith(TOKEN_PREFIX)) return null;
    const hash = sha256(token);
    const row = db.raw
      .prepare("SELECT id, label FROM browser_ext_tokens WHERE token_hash = ?")
      .get(hash) as { id: string; label: string } | undefined;
    if (!row) return null;
    db.raw.prepare("UPDATE browser_ext_tokens SET last_used_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
    return row;
  }

  function listPermissions(): BrowserSitePermission[] {
    const rows = db.raw
      .prepare("SELECT origin, decision, updated_at FROM browser_site_permissions ORDER BY updated_at DESC")
      .all() as Array<{ origin: string; decision: "allow" | "deny"; updated_at: string }>;
    return rows.map((row) => ({ origin: row.origin, decision: row.decision, updatedAt: row.updated_at }));
  }

  function setPermission(originInput: string, decision: "allow" | "deny"): BrowserSitePermission {
    const origin = extractHttpOrigin(originInput);
    if (!origin) throw httpError(400, "Use an http:// or https:// origin.");
    if (decision !== "allow" && decision !== "deny") throw httpError(400, "Decision must be 'allow' or 'deny'.");
    const updatedAt = new Date().toISOString();
    db.raw
      .prepare(
        `INSERT INTO browser_site_permissions (origin, decision, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(origin) DO UPDATE SET decision = excluded.decision, updated_at = excluded.updated_at`,
      )
      .run(origin, decision, updatedAt);
    recordAudit?.({ action: "browser_ext.permission.set", target: origin, status: decision === "allow" ? "ok" : "denied" });
    emitChange("permissions");
    return { origin, decision, updatedAt };
  }

  function deletePermission(originInput: string): boolean {
    const origin = extractHttpOrigin(originInput) ?? originInput.trim().toLowerCase();
    const res = db.raw.prepare("DELETE FROM browser_site_permissions WHERE origin = ?").run(origin);
    if (res.changes > 0) {
      emitChange("permissions");
      return true;
    }
    return false;
  }

  function savedPermission(origin: string): "allow" | "deny" | null {
    const row = db.raw
      .prepare("SELECT decision FROM browser_site_permissions WHERE origin = ?")
      .get(origin) as { decision?: "allow" | "deny" } | undefined;
    return row?.decision ?? null;
  }

  function resolveApproval(id: string, decision: BrowserSiteDecision): boolean {
    const pending = pendingApprovals.get(id);
    if (!pending) return false;
    pendingApprovals.delete(id);
    clearTimeout(pending.timer);
    if (decision === "allow" || decision === "deny") {
      setPermission(pending.origin, decision);
    }
    pending.resolve(decision);
    emitChange("approvals");
    return true;
  }

  async function requireOriginPermission(opts: { origin: string; action: string; tabId?: number; url?: string }) {
    const saved = savedPermission(opts.origin);
    if (saved === "allow") return;
    if (saved === "deny") throw httpError(403, `Access to ${opts.origin} is blocked by browser permissions.`);

    const id = randomUUID().slice(0, 12);
    const createdAt = new Date().toISOString();
    const decision = await new Promise<BrowserSiteDecision>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingApprovals.delete(id);
        emitChange("approvals");
        reject(httpError(408, `Timed out waiting for permission on ${opts.origin}.`));
      }, approvalTimeoutMs);
      const entry: PendingApprovalEntry = {
        id,
        origin: opts.origin,
        action: opts.action,
        ...(opts.tabId !== undefined ? { tabId: opts.tabId } : {}),
        ...(opts.url ? { url: opts.url } : {}),
        createdAt,
        resolve,
        reject,
        timer,
      };
      pendingApprovals.set(id, entry);
      broadcast({
        type: "approval.requested",
        approval: {
          id,
          origin: opts.origin,
          action: opts.action,
          ...(opts.tabId !== undefined ? { tabId: opts.tabId } : {}),
          ...(opts.url ? { url: opts.url } : {}),
          createdAt,
        },
      });
      emitChange("approvals");
    });

    if (decision === "deny") {
      throw httpError(403, `User denied browser access to ${opts.origin}.`);
    }
  }

  function activeClient(): ExtensionClient {
    for (const client of clients.values()) {
      if (client.ws.readyState === WebSocket.OPEN) return client;
    }
    throw httpError(503, "No Chrome extension is connected. Pair the extension in Settings → Computer.");
  }

  function callExtension<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const client = activeClient();
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        reject(httpError(504, `Chrome extension timed out on ${method}.`));
      }, rpcTimeoutMs);
      pendingRpc.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      try {
        client.ws.send(JSON.stringify({ type: "rpc", id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        pendingRpc.delete(id);
        reject(error instanceof Error ? error : new Error("Failed to send RPC to Chrome extension."));
      }
    });
  }

  async function listTabs(): Promise<BrowserExtTab[]> {
    const client = activeClient();
    try {
      const res = await callExtension<{ tabs?: BrowserExtTab[] }>("tabs.list", {});
      if (Array.isArray(res?.tabs)) {
        client.tabs = res.tabs;
        return res.tabs;
      }
    } catch {
      if (client.tabs.length) return client.tabs;
      throw httpError(503, "Couldn't read open Chrome tabs.");
    }
    return client.tabs;
  }

  async function resolveTab(tabId?: number): Promise<BrowserExtTab> {
    const tabs = await listTabs();
    const match = tabId !== undefined
      ? tabs.find((t) => t.tabId === tabId)
      : tabs.find((t) => t.active) ?? tabs[0];
    if (!match) throw httpError(404, "No matching Chrome tab found.");
    return match;
  }

  async function readPage(tabId?: number): Promise<BrowserExtSnapshot> {
    const tab = await resolveTab(tabId);
    const origin = extractHttpOrigin(tab.url);
    if (!origin) throw httpError(400, "Only http:// and https:// Chrome tabs can be read.");
    await requireOriginPermission({ origin, action: "read_page", tabId: tab.tabId, url: tab.url });
    return callExtension<BrowserExtSnapshot>("page.read", { tabId: tab.tabId });
  }

  async function act(input: {
    action: BrowserExtAction;
    tabId?: number;
    url?: string;
    ref?: string;
    text?: string;
    deltaY?: number;
  }): Promise<Record<string, unknown>> {
    if (input.action === "navigate") {
      if (!input.url || !isValidNavigableUrl(input.url)) {
        throw httpError(400, "Enter a valid http:// or https:// URL.");
      }
      const navOrigin = extractHttpOrigin(input.url)!;
      await requireOriginPermission({ origin: navOrigin, action: "navigate", tabId: input.tabId, url: input.url });
      const tab = await resolveTab(input.tabId).catch(() => null);
      return callExtension<Record<string, unknown>>("page.act", {
        ...input,
        ...(tab ? { tabId: tab.tabId } : {}),
      });
    }
    const tab = await resolveTab(input.tabId);
    const origin = extractHttpOrigin(tab.url);
    if (!origin) throw httpError(400, "Only http:// and https:// Chrome tabs can be controlled.");
    await requireOriginPermission({ origin, action: input.action, tabId: tab.tabId, url: tab.url });
    return callExtension<Record<string, unknown>>("page.act", { ...input, tabId: tab.tabId });
  }

  async function fillSecret({
    loginId,
    field,
    tabId,
  }: {
    loginId: string;
    field: "password" | "username";
    tabId?: number;
  }): Promise<{ filled: true; field: "password" | "username"; site: string; tabId: number }> {
    const tab = await resolveTab(tabId);
    const origin = extractHttpOrigin(tab.url);
    if (!origin) throw httpError(400, "Active Chrome tab does not have a valid http(s) URL.");
    const item = await vault.get(loginId, { reveal: true });
    if (!item || item.type !== "login") throw httpError(404, "Vault login not found.");
    if (!matchesSite(tab.url, item.website)) {
      throw httpError(403, `Vault login "${item.title ?? loginId}" does not match ${origin}.`);
    }
    const secretValue = field === "password" ? item.password : item.username;
    if (!secretValue) throw httpError(400, `Vault login has no ${field} saved.`);
    await requireOriginPermission({ origin, action: `fill_${field}`, tabId: tab.tabId, url: tab.url });
    await callExtension("page.act", {
      action: "fill_secret",
      tabId: tab.tabId,
      field,
      value: secretValue,
    });
    recordAudit?.({ action: `browser_ext.vault_fill_${field}`, target: origin, status: "ok" });
    return { filled: true, field, site: origin, tabId: tab.tabId };
  }

  function status() {
    const connectedClients = [...clients.values()].filter((c) => c.ws.readyState === WebSocket.OPEN);
    const tabs = connectedClients[0]?.tabs ?? [];
    return {
      connected: connectedClients.length > 0,
      clientCount: connectedClients.length,
      tabs,
      tokens: listTokens(),
      permissions: listPermissions(),
      pending: [...pendingApprovals.values()].map(({ id, origin, action, tabId, url, createdAt }) => ({
        id,
        origin,
        action,
        ...(tabId !== undefined ? { tabId } : {}),
        ...(url ? { url } : {}),
        createdAt,
      })),
    };
  }

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL) {
    const authHeader = String(req.headers.authorization ?? "");
    const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    const tokenValue = bearer || url.searchParams.get("token") || "";
    const tokenRecord = verifyToken(tokenValue);
    if (!tokenRecord) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const clientId = randomUUID();
      const client: ExtensionClient = {
        id: clientId,
        tokenId: tokenRecord.id,
        ws,
        tabs: [],
        connectedAt: new Date().toISOString(),
      };
      clients.set(clientId, client);
      emitChange("connected");

      ws.on("message", (data) => {
        let msg: any;
        try { msg = JSON.parse(String(data)); } catch { return; }
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "tabs" && Array.isArray(msg.tabs)) {
          client.tabs = msg.tabs;
          emitChange("tabs");
        } else if (msg.type === "rpc.result" && typeof msg.id === "string") {
          const pending = pendingRpc.get(msg.id);
          if (!pending) return;
          pendingRpc.delete(msg.id);
          clearTimeout(pending.timer);
          if (msg.ok) pending.resolve(msg.result);
          else pending.reject(httpError(502, String(msg.error ?? "Chrome extension error")));
        } else if (msg.type === "approval.resolve" && typeof msg.id === "string") {
          if (msg.decision === "allow" || msg.decision === "once" || msg.decision === "deny") {
            resolveApproval(msg.id, msg.decision);
          }
        } else if (msg.type === "sidepanel.request" && typeof msg.id === "string") {
          void (async () => {
            try {
              if (msg.method === "bots.list") {
                const bots = listBotsSummary ? await listBotsSummary() : [];
                ws.send(JSON.stringify({ type: "sidepanel.response", id: msg.id, ok: true, result: { bots, status: status() } }));
              } else if (msg.method === "chat.send" && sendBotMessage) {
                const botSlug = String(msg.params?.botSlug ?? "");
                const text = String(msg.params?.text ?? "");
                if (!botSlug || !text.trim()) throw httpError(400, "Select a Bot and enter a message.");
                const res = await sendBotMessage({ botSlug, text });
                ws.send(JSON.stringify({ type: "sidepanel.response", id: msg.id, ok: res.ok, result: res, ...(res.error ? { error: res.error } : {}) }));
              } else {
                ws.send(JSON.stringify({ type: "sidepanel.response", id: msg.id, ok: false, error: "Unsupported sidepanel action." }));
              }
            } catch (error) {
              ws.send(JSON.stringify({ type: "sidepanel.response", id: msg.id, ok: false, error: error instanceof Error ? error.message : "Sidepanel request failed." }));
            }
          })();
        }
      });

      ws.on("close", () => {
        clients.delete(clientId);
        emitChange("disconnected");
      });
    });
  }

  function close() {
    for (const pending of pendingRpc.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Bridge closed"));
    }
    pendingRpc.clear();
    for (const pending of pendingApprovals.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Bridge closed"));
    }
    pendingApprovals.clear();
    for (const client of clients.values()) {
      try { client.ws.close(); } catch {}
    }
    clients.clear();
    wss.close();
  }

  return {
    createToken,
    listTokens,
    revokeToken,
    verifyToken,
    listPermissions,
    setPermission,
    deletePermission,
    resolveApproval,
    listTabs,
    readPage,
    act,
    fillSecret,
    status,
    handleUpgrade,
    close,
  };
}

export type BrowserExtBridge = ReturnType<typeof createBrowserExtBridge>;

const ok = (value: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const err = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

const BROWSER_EXT_TOOL_DEFS: ReadonlyArray<{ name: string; description: string; inputSchema: Record<string, unknown> }> = [
  {
    name: "browser_ext_list_tabs",
    description: "List open tabs in the user's connected Chrome browser extension.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "browser_ext_read_page",
    description: "Read bounded text, selection, and interactive element refs [e1..eN] from a connected Chrome tab (asks per-origin permission).",
    inputSchema: {
      type: "object",
      properties: { tabId: { type: "number", description: "Optional Chrome tab id; defaults to active tab." } },
    },
  },
  {
    name: "browser_ext_act",
    description: "Interact with a connected Chrome tab: navigate, click, type, scroll, back, forward, or reload.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["navigate", "click", "type", "scroll", "back", "forward", "reload"] },
        tabId: { type: "number" },
        url: { type: "string" },
        ref: { type: "string", description: "Element ref such as e1 from browser_ext_read_page." },
        text: { type: "string" },
        deltaY: { type: "number" },
      },
      required: ["action"],
    },
  },
  {
    name: "browser_ext_fill_secret",
    description: "Fill a saved Vault login's username or password into the active Chrome tab on the matching domain without reading the password.",
    inputSchema: {
      type: "object",
      properties: {
        loginId: { type: "string" },
        field: { type: "string", enum: ["password", "username"] },
        tabId: { type: "number" },
      },
      required: ["loginId"],
    },
  },
];

export function createBrowserExtTools(bridge: BrowserExtBridge): ExtraTools {
  return {
    tools: BROWSER_EXT_TOOL_DEFS,
    instructions: "Use browser_ext_* tools ONLY when controlling the user's paired Chrome extension tabs. For normal web browsing/screenshots in Pixza Bot's Computer view, prefer T3's built-in browser tools when available.",
    async call(name, args) {
      try {
        if (name === "browser_ext_list_tabs") return ok({ tabs: await bridge.listTabs() });
        if (name === "browser_ext_read_page") {
          return ok(await bridge.readPage(typeof args.tabId === "number" ? args.tabId : undefined));
        }
        if (name === "browser_ext_act") {
          return ok(await bridge.act({
            action: args.action,
            tabId: typeof args.tabId === "number" ? args.tabId : undefined,
            url: typeof args.url === "string" ? args.url : undefined,
            ref: typeof args.ref === "string" ? args.ref : undefined,
            text: typeof args.text === "string" ? args.text : undefined,
            deltaY: typeof args.deltaY === "number" ? args.deltaY : undefined,
          }));
        }
        if (name === "browser_ext_fill_secret") {
          return ok(await bridge.fillSecret({
            loginId: String(args.loginId ?? ""),
            field: args.field === "username" ? "username" : "password",
            tabId: typeof args.tabId === "number" ? args.tabId : undefined,
          }));
        }
        return err(`Unknown browser extension tool: ${name}`);
      } catch (error) {
        return err(error instanceof Error ? error.message : "Browser extension request failed.");
      }
    },
  };
}
