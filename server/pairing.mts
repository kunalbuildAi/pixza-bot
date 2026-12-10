import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { WebSocket } from "ws";
import type { PairingTokenSummary, RelayStatus } from "../shared/phase4.mts";
import type { ThreebotDb } from "./db.mts";
import type { GatewayEventName } from "./routes/events.mts";
import { createRouter, type RouteContext, type SendFn } from "./routes/router.mts";

const PAIRING_TTL_MS = 15 * 60 * 1000;

function hashCode(code: string): string {
  return createHash("sha256").update(`pair:${code}`, "utf8").digest("hex");
}

function toSummary(row: Record<string, unknown>): PairingTokenSummary {
  return {
    id: String(row.id),
    label: String(row.label ?? "Companion Device"),
    code: String(row.code),
    claimed: Number(row.claimed ?? 0) !== 0,
    claimedDeviceName: typeof row.claimed_device_name === "string" ? row.claimed_device_name : null,
    createdAt: String(row.created_at),
    expiresAt: String(row.expires_at),
    claimedAt: typeof row.claimed_at === "string" ? row.claimed_at : null,
  };
}

/** Companion device 6-digit pairing store + optional outbound NAT relay (F7). */
export function createPairingService({
  db,
  relayUrl = process.env.RELAY_URL?.trim() || null,
  events,
  recordAudit,
}: {
  db: ThreebotDb;
  relayUrl?: string | null;
  events?: { emit: (topic: GatewayEventName, data?: unknown) => void };
  recordAudit?: (entry: { action: string; target?: string; status?: "ok" | "error" | "denied"; details?: Record<string, unknown> }) => void;
}) {
  let socket: WebSocket | null = null;
  let lastConnectedAt: string | null = null;
  let lastError: string | null = null;
  let activeRelayUrl: string | null = relayUrl;

  function list(): PairingTokenSummary[] {
    const now = new Date().toISOString();
    db.raw.prepare("DELETE FROM pairing_tokens WHERE claimed = 0 AND expires_at < ?").run(now);
    const rows = db.raw
      .prepare("SELECT id, label, code, claimed, claimed_device_name, created_at, expires_at, claimed_at FROM pairing_tokens ORDER BY created_at DESC LIMIT 30")
      .all() as Array<Record<string, unknown>>;
    return rows.map(toSummary);
  }

  function create(label = "Mobile Companion"): PairingTokenSummary {
    const cleanLabel = String(label || "Mobile Companion").trim().slice(0, 64) || "Mobile Companion";
    const id = `pair_${randomUUID()}`;
    const code = String(randomInt(100_000, 999_999));
    const secretToken = randomBytes(24).toString("hex");
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + PAIRING_TTL_MS);
    db.raw
      .prepare(
        "INSERT INTO pairing_tokens (id, label, code, token_hash, claimed, created_at, expires_at) VALUES (?, ?, ?, ?, 0, ?, ?)",
      )
      .run(id, cleanLabel, code, hashCode(`${code}:${secretToken}`), createdAt.toISOString(), expiresAt.toISOString());
    recordAudit?.({ action: "pairing.created", target: id, status: "ok", details: { label: cleanLabel } });
    events?.emit("pairing", { action: "created", id });
    return {
      id,
      label: cleanLabel,
      code,
      claimed: false,
      claimedDeviceName: null,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      claimedAt: null,
    };
  }

  function claim(code: string, deviceName = "Browser Companion"): PairingTokenSummary {
    const normalized = String(code ?? "").trim();
    if (!/^\d{6}$/.test(normalized)) {
      throw Object.assign(new Error("Enter a valid 6-digit pairing code."), { status: 400 });
    }
    const row = db.raw
      .prepare("SELECT id, label, code, claimed, claimed_device_name, created_at, expires_at, claimed_at FROM pairing_tokens WHERE code = ?")
      .get(normalized) as Record<string, unknown> | undefined;
    if (!row) throw Object.assign(new Error("Pairing code not found or expired."), { status: 404 });
    if (Number(row.claimed) !== 0) throw Object.assign(new Error("Pairing code has already been used."), { status: 409 });
    if (Date.parse(String(row.expires_at)) <= Date.now()) {
      db.raw.prepare("DELETE FROM pairing_tokens WHERE id = ?").run(String(row.id));
      throw Object.assign(new Error("Pairing code expired."), { status: 410 });
    }
    const claimedAt = new Date().toISOString();
    const cleanDevice = String(deviceName || "Browser Companion").trim().slice(0, 64) || "Browser Companion";
    db.raw
      .prepare("UPDATE pairing_tokens SET claimed = 1, claimed_device_name = ?, claimed_at = ? WHERE id = ?")
      .run(cleanDevice, claimedAt, String(row.id));
    recordAudit?.({ action: "pairing.claimed", target: String(row.id), status: "ok", details: { deviceName: cleanDevice } });
    events?.emit("pairing", { action: "claimed", id: String(row.id) });
    return { ...toSummary(row), claimed: true, claimedDeviceName: cleanDevice, claimedAt };
  }

  function revoke(id: string): boolean {
    const res = db.raw.prepare("DELETE FROM pairing_tokens WHERE id = ?").run(id);
    if (res.changes > 0) {
      recordAudit?.({ action: "pairing.revoked", target: id, status: "ok" });
      events?.emit("pairing", { action: "revoked", id });
      return true;
    }
    return false;
  }

  function startRelay(urlOverride?: string | null) {
    if (urlOverride !== undefined) activeRelayUrl = urlOverride ? urlOverride.trim() : null;
    if (socket) {
      try { socket.close(); } catch {}
      socket = null;
    }
    if (!activeRelayUrl) return;
    try {
      const parsed = new URL(activeRelayUrl);
      if (!["ws:", "wss:"].includes(parsed.protocol)) {
        lastError = "Relay URL must start with ws:// or wss://";
        return;
      }
      const ws = new WebSocket(parsed.href);
      socket = ws;
      ws.on("open", () => {
        lastConnectedAt = new Date().toISOString();
        lastError = null;
        events?.emit("pairing", { action: "relay-connected" });
      });
      ws.on("error", (err) => {
        lastError = err.message;
      });
      ws.on("close", () => {
        if (socket === ws) socket = null;
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : "Invalid relay URL";
    }
  }

  function stopRelay() {
    if (socket) {
      try { socket.close(); } catch {}
      socket = null;
    }
  }

  function relayStatus(): RelayStatus {
    return {
      configured: Boolean(activeRelayUrl),
      relayUrl: activeRelayUrl,
      connected: Boolean(socket && socket.readyState === WebSocket.OPEN),
      lastConnectedAt,
      lastError,
    };
  }

  return {
    list,
    create,
    claim,
    revoke,
    startRelay,
    stopRelay,
    relayStatus,
  };
}

export type PairingService = ReturnType<typeof createPairingService>;

export function createPairingRoutes({
  pairing,
  cookieName,
  makeSession,
  isHttps,
  send,
  readBody,
  requireJson,
}: {
  pairing: PairingService;
  cookieName: string;
  makeSession: () => string;
  isHttps: (req: IncomingMessage) => boolean;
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
      return send(ctx.res, status, { error: status === 500 ? "Pairing request failed." : String((error as Error).message) });
    }
  };

  router.get("/api/pairing/status", safe(() => ({ pairings: pairing.list(), relay: pairing.relayStatus() })));

  router.post("/api/pairing/create", safe(async ({ req }) => {
    requireJson(req);
    const body = (await readBody(req, 8 * 1024)) as { label?: unknown };
    return { pairing: pairing.create(typeof body?.label === "string" ? body.label : undefined) };
  }));

  router.post("/api/pairing/claim", async ({ req, res }) => {
    try {
      requireJson(req);
      const body = (await readBody(req, 8 * 1024)) as { code?: unknown; deviceName?: unknown };
      const claimed = pairing.claim(
        String(body?.code ?? ""),
        typeof body?.deviceName === "string" ? body.deviceName : undefined,
      );
      const secure = isHttps(req) ? "; Secure" : "";
      const cookie = `${cookieName}=${makeSession()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 24 * 3600}${secure}`;
      return send(res, 200, { ok: true, pairing: claimed }, { "set-cookie": cookie, "cache-control": "no-store" });
    } catch (error) {
      const status = Number((error as { status?: number }).status) || 500;
      return send(res, status, { error: String((error as Error).message) });
    }
  });

  router.delete(/^\/api\/pairing\/([\w-]+)$/, safe(({ match }) => ({ revoked: pairing.revoke(match![1]) })));

  return { handle: router.handle };
}
