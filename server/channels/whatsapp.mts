import { randomInt } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import type { WhatsAppAllowEntry, WhatsAppMode, WhatsAppPendingSender, WhatsAppStatus } from "../../shared/phase3.mts";
import type { AuditInput, ThreebotDb } from "../db.mts";
import type { EventStream } from "../routes/events.mts";
import type { ChannelAdapter, ChannelInboundMessage } from "./types.mts";

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

export type WhatsAppDriverCallbacks = {
  onQr: (qr: string) => void;
  onPairingCode: (code: string) => void;
  onConnected: (phoneNumber: string | null) => void;
  onDisconnected: (reason: string) => void;
  onInbound: (msg: Omit<ChannelInboundMessage, "channel">) => void | Promise<void>;
};

export interface WhatsAppDriver {
  start(opts: { authDir: string; method: "qr" | "code"; phoneNumber?: string; callbacks: WhatsAppDriverCallbacks }): Promise<void>;
  stop(): Promise<void>;
  sendText(jid: string, text: string): Promise<void>;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_PENDING = 100;

function parseReplyBot(text: string, allowEntry: WhatsAppAllowEntry | null, defaultBotSlug: string | null, botExists?: (slug: string) => boolean): {
  botSlug: string | null;
  cleanedText: string;
} {
  const mention = text.match(/^\s*@([a-z0-9][a-z0-9-]{0,62})\b\s*([\s\S]*)$/i);
  if (mention) {
    const candidate = mention[1].toLowerCase();
    if (!botExists || botExists(candidate)) {
      return { botSlug: candidate, cleanedText: mention[2].trim() || text.trim() };
    }
  }
  return { botSlug: allowEntry?.botSlug ?? defaultBotSlug, cleanedText: text.trim() };
}

async function createDefaultBaileysDriver(): Promise<WhatsAppDriver | null> {
  // Dynamically load optional @whiskeysockets/baileys if installed in server/node_modules.
  let baileys: any;
  try {
    const pkg = "@whiskeysockets/baileys";
    baileys = await import(pkg);
  } catch {
    return null;
  }
  let sock: any = null;
  return {
    async start({ authDir, method, phoneNumber, callbacks }) {
      await fs.mkdir(authDir, { recursive: true, mode: 0o700 });
      const { state, saveCreds } = await baileys.useMultiFileAuthState(authDir);
      const makeSocket = baileys.default ?? baileys.makeWASocket;
      sock = makeSocket({
        auth: state,
        printQRInTerminal: false,
      });
      sock.ev.on("creds.update", saveCreds);
      sock.ev.on("connection.update", (update: any) => {
        if (update.qr) callbacks.onQr(String(update.qr));
        if (update.connection === "open") {
          const id = sock?.user?.id ? String(sock.user.id).split(":")[0].split("@")[0] : null;
          callbacks.onConnected(id);
        } else if (update.connection === "close") {
          callbacks.onDisconnected(String(update.lastDisconnect?.error?.message ?? "Disconnected"));
        }
      });
      sock.ev.on("messages.upsert", (upsert: any) => {
        for (const m of upsert?.messages ?? []) {
          const text = m?.message?.conversation ?? m?.message?.extendedTextMessage?.text;
          const jid = String(m?.key?.remoteJid ?? "");
          if (!jid || typeof text !== "string" || !text.trim()) continue;
          void callbacks.onInbound({
            senderId: jid,
            senderName: m.pushName ?? jid,
            text,
            fromMe: Boolean(m?.key?.fromMe),
            receivedAt: new Date().toISOString(),
          });
        }
      });
      if (method === "code" && phoneNumber && !sock.authState?.creds?.registered) {
        const clean = phoneNumber.replace(/[^0-9]/g, "");
        if (clean.length < 8) throw httpError(400, "Enter a phone number in international format without +.");
        const code = await sock.requestPairingCode(clean);
        callbacks.onPairingCode(String(code));
      }
    },
    async stop() {
      try { sock?.end?.(); } catch {}
      sock = null;
    },
    async sendText(jid: string, text: string) {
      if (!sock) throw httpError(503, "WhatsApp is not linked.");
      await sock.sendMessage(jid, { text });
    },
  };
}

export function createWhatsAppChannel({
  db,
  appDir,
  routeToBot,
  botExists,
  driverFactory = createDefaultBaileysDriver,
  events,
  recordAudit,
}: {
  db: ThreebotDb;
  appDir: string;
  routeToBot: (opts: { botSlug: string; senderId: string; text: string }) => Promise<{ reply?: string } | void>;
  botExists?: (slug: string) => boolean;
  driverFactory?: () => Promise<WhatsAppDriver | null> | WhatsAppDriver | null;
  events?: EventStream;
  recordAudit?: (entry: AuditInput) => void;
}): ChannelAdapter & {
  status(): WhatsAppStatus;
  configure(patch: { mode?: WhatsAppMode; defaultBotSlug?: string | null }): WhatsAppStatus;
  pair(opts: { method: "qr" | "code"; phoneNumber?: string }): Promise<WhatsAppStatus>;
  approve(opts: { senderId: string; code: string; botSlug?: string | null }): { approved: true; entry: WhatsAppAllowEntry };
  deny(senderId: string): boolean;
  unlink(): Promise<void>;
  handleInbound(msg: Omit<ChannelInboundMessage, "channel">): Promise<{ handled: boolean; pendingCode?: string }>;
} {
  const authDir = path.join(appDir, "channels", "whatsapp");
  const handlers = new Set<(msg: ChannelInboundMessage) => void | Promise<void>>();
  let driver: WhatsAppDriver | null = null;
  let linked = false;
  let connecting = false;
  let driverReady = false;
  let phoneNumber: string | null = db.getMeta("whatsapp:phone");
  let qrCode: string | null = null;
  let pairingCode: string | null = null;
  let lastError: string | null = null;

  const emit = (reason: string) => events?.emit("channels", { channel: "whatsapp", reason });

  function getConfig(): { mode: WhatsAppMode; defaultBotSlug: string | null } {
    try {
      const parsed = JSON.parse(db.getMeta("whatsapp:config") ?? "{}") as Record<string, unknown>;
      return {
        mode: parsed.mode === "dedicated" ? "dedicated" : "personal",
        defaultBotSlug: typeof parsed.defaultBotSlug === "string" && parsed.defaultBotSlug ? parsed.defaultBotSlug : null,
      };
    } catch {
      return { mode: "personal", defaultBotSlug: null };
    }
  }

  function listAllowlist(): WhatsAppAllowEntry[] {
    const rows = db.raw
      .prepare("SELECT sender_id, bot_slug, approved_at FROM whatsapp_allowlist ORDER BY approved_at DESC")
      .all() as Array<{ sender_id: string; bot_slug: string | null; approved_at: string }>;
    return rows.map((r) => ({ senderId: r.sender_id, botSlug: r.bot_slug, approvedAt: r.approved_at }));
  }

  function listPending(): WhatsAppPendingSender[] {
    const rows = db.raw
      .prepare("SELECT sender_id, display_name, code, last_message, requested_at FROM whatsapp_pending ORDER BY requested_at DESC")
      .all() as Array<{ sender_id: string; display_name: string; code: string; last_message: string; requested_at: string }>;
    return rows.map((r) => ({
      senderId: r.sender_id,
      displayName: r.display_name,
      code: r.code,
      lastMessage: r.last_message,
      requestedAt: r.requested_at,
    }));
  }

  function status(): WhatsAppStatus {
    const cfg = getConfig();
    return {
      linked,
      connecting,
      driverReady,
      mode: cfg.mode,
      defaultBotSlug: cfg.defaultBotSlug,
      phoneNumber,
      qrCode,
      pairingCode,
      lastError,
      allowlist: listAllowlist(),
      pending: listPending(),
    };
  }

  function configure(patch: { mode?: WhatsAppMode; defaultBotSlug?: string | null }): WhatsAppStatus {
    const current = getConfig();
    const mode: WhatsAppMode = patch.mode === "dedicated" ? "dedicated" : patch.mode === "personal" ? "personal" : current.mode;
    let defaultBotSlug = current.defaultBotSlug;
    if ("defaultBotSlug" in patch) {
      if (patch.defaultBotSlug === null || patch.defaultBotSlug === "") defaultBotSlug = null;
      else if (typeof patch.defaultBotSlug === "string" && SLUG_RE.test(patch.defaultBotSlug.trim())) {
        defaultBotSlug = patch.defaultBotSlug.trim();
      } else {
        throw httpError(400, "Invalid default Bot slug.");
      }
    }
    db.setMeta("whatsapp:config", JSON.stringify({ mode, defaultBotSlug }));
    emit("config");
    return status();
  }

  async function ensureDriver(): Promise<WhatsAppDriver | null> {
    if (driver) {
      driverReady = true;
      return driver;
    }
    driver = await driverFactory();
    driverReady = Boolean(driver);
    return driver;
  }

  async function pair({ method, phoneNumber: targetPhone }: { method: "qr" | "code"; phoneNumber?: string }): Promise<WhatsAppStatus> {
    if (method !== "qr" && method !== "code") throw httpError(400, "Pairing method must be 'qr' or 'code'.");
    const active = await ensureDriver();
    if (!active) {
      lastError = "Install @whiskeysockets/baileys in server/ to pair a live WhatsApp Web device.";
      emit("driver-missing");
      throw httpError(501, lastError);
    }
    connecting = true;
    lastError = null;
    qrCode = null;
    pairingCode = null;
    emit("pairing");

    try {
      await active.start({
        authDir,
        method,
        phoneNumber: targetPhone,
        callbacks: {
          onQr: (qr) => {
            qrCode = qr;
            emit("qr");
          },
          onPairingCode: (code) => {
            pairingCode = code;
            emit("code");
          },
          onConnected: (phone) => {
            linked = true;
            connecting = false;
            qrCode = null;
            pairingCode = null;
            phoneNumber = phone;
            if (phone) db.setMeta("whatsapp:phone", phone);
            recordAudit?.({ action: "channels.whatsapp.linked", target: phone ?? "whatsapp", status: "ok" });
            emit("connected");
          },
          onDisconnected: (reason) => {
            linked = false;
            connecting = false;
            lastError = reason;
            emit("disconnected");
          },
          onInbound: (msg) => handleInbound(msg).then(() => {}),
        },
      });
    } catch (err) {
      connecting = false;
      lastError = err instanceof Error ? err.message : "Failed to start WhatsApp pairing.";
      emit("error");
      throw err;
    }
    return status();
  }

  async function sendMessage(recipientId: string, text: string) {
    const active = await ensureDriver();
    if (!active) throw httpError(503, "WhatsApp driver is unavailable.");
    await active.sendText(recipientId, text);
  }

  async function handleInbound(raw: Omit<ChannelInboundMessage, "channel">): Promise<{ handled: boolean; pendingCode?: string }> {
    const msg: ChannelInboundMessage = { ...raw, channel: "whatsapp" };
    for (const h of handlers) await h(msg);

    const cfg = getConfig();
    const allowRow = db.raw
      .prepare("SELECT sender_id, bot_slug, approved_at FROM whatsapp_allowlist WHERE sender_id = ?")
      .get(msg.senderId) as { sender_id: string; bot_slug: string | null; approved_at: string } | undefined;
    const allowEntry: WhatsAppAllowEntry | null = allowRow
      ? { senderId: allowRow.sender_id, botSlug: allowRow.bot_slug, approvedAt: allowRow.approved_at }
      : null;

    const isSelfChat = Boolean(msg.fromMe) || (Boolean(phoneNumber) && msg.senderId.startsWith(phoneNumber!));
    const authorized = cfg.mode === "personal" ? isSelfChat || Boolean(allowEntry) : Boolean(allowEntry);

    if (!authorized) {
      if (cfg.mode === "personal") return { handled: false };
      // Dedicated mode: issue or reuse a 6-digit pairing code and notify sender
      const existingPending = db.raw
        .prepare("SELECT code FROM whatsapp_pending WHERE sender_id = ?")
        .get(msg.senderId) as { code?: string } | undefined;
      const code = existingPending?.code ?? String(randomInt(100_000, 1_000_000));
      const countRow = db.raw.prepare("SELECT COUNT(*) AS n FROM whatsapp_pending").get() as { n: number };
      if (!existingPending && countRow.n >= MAX_PENDING) {
        db.raw.prepare("DELETE FROM whatsapp_pending WHERE sender_id IN (SELECT sender_id FROM whatsapp_pending ORDER BY requested_at ASC LIMIT 1)").run();
      }
      db.raw
        .prepare(
          `INSERT INTO whatsapp_pending (sender_id, display_name, code, last_message, requested_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(sender_id) DO UPDATE SET display_name = excluded.display_name, last_message = excluded.last_message, requested_at = excluded.requested_at`,
        )
        .run(msg.senderId, msg.senderName ?? msg.senderId, code, msg.text.slice(0, 500), msg.receivedAt);

      recordAudit?.({ action: "channels.whatsapp.pending", target: msg.senderId, status: "ok" });
      emit("pending");
      if (driver && linked) {
        await driver.sendText(msg.senderId, `Pixza Bot pairing code: ${code}. Ask the owner to approve this code in Settings → Channels.`).catch(() => {});
      }
      return { handled: false, pendingCode: code };
    }

    const { botSlug, cleanedText } = parseReplyBot(msg.text, allowEntry, cfg.defaultBotSlug, botExists);
    if (!botSlug) return { handled: false };
    const result = await routeToBot({ botSlug, senderId: msg.senderId, text: cleanedText });
    if (result && typeof result.reply === "string" && result.reply.trim() && driver && linked) {
      await driver.sendText(msg.senderId, result.reply).catch(() => {});
    }
    return { handled: true };
  }

  function approve({ senderId, code, botSlug }: { senderId: string; code: string; botSlug?: string | null }) {
    const cleanSender = String(senderId ?? "").trim();
    if (!cleanSender) throw httpError(400, "senderId is required.");
    const pending = db.raw
      .prepare("SELECT sender_id, code FROM whatsapp_pending WHERE sender_id = ?")
      .get(cleanSender) as { sender_id: string; code: string } | undefined;
    if (pending && pending.code !== String(code ?? "").trim()) {
      throw httpError(400, "Verification code does not match.");
    }
    const targetBot = botSlug && SLUG_RE.test(botSlug.trim()) ? botSlug.trim() : getConfig().defaultBotSlug;
    const approvedAt = new Date().toISOString();
    db.transaction(() => {
      db.raw
        .prepare("INSERT INTO whatsapp_allowlist (sender_id, bot_slug, approved_at) VALUES (?, ?, ?) ON CONFLICT(sender_id) DO UPDATE SET bot_slug = excluded.bot_slug, approved_at = excluded.approved_at")
        .run(cleanSender, targetBot, approvedAt);
      db.raw.prepare("DELETE FROM whatsapp_pending WHERE sender_id = ?").run(cleanSender);
    });
    recordAudit?.({ action: "channels.whatsapp.approve", target: cleanSender, botSlug: targetBot, status: "ok" });
    emit("allowlist");
    return { approved: true as const, entry: { senderId: cleanSender, botSlug: targetBot, approvedAt } };
  }

  function deny(senderId: string): boolean {
    const clean = String(senderId ?? "").trim();
    const res1 = db.raw.prepare("DELETE FROM whatsapp_pending WHERE sender_id = ?").run(clean);
    const res2 = db.raw.prepare("DELETE FROM whatsapp_allowlist WHERE sender_id = ?").run(clean);
    if (Number(res1.changes) + Number(res2.changes) > 0) {
      emit("allowlist");
      return true;
    }
    return false;
  }

  async function start() {
    const active = await ensureDriver();
    if (!active) return;
    if (existsSync(path.join(authDir, "creds.json"))) {
      await pair({ method: "qr" }).catch(() => {});
    }
  }

  async function stop() {
    try { await driver?.stop(); } catch {}
    linked = false;
    connecting = false;
  }

  async function unlink() {
    await stop();
    phoneNumber = null;
    qrCode = null;
    pairingCode = null;
    lastError = null;
    db.setMeta("whatsapp:phone", "");
    if (existsSync(authDir)) await fs.rm(authDir, { recursive: true, force: true });
    recordAudit?.({ action: "channels.whatsapp.unlink", target: "whatsapp", status: "ok" });
    emit("unlinked");
  }

  function onMessage(handler: (msg: ChannelInboundMessage) => void | Promise<void>) {
    handlers.add(handler);
    return () => handlers.delete(handler);
  }

  return {
    id: "whatsapp",
    start,
    stop,
    sendMessage,
    onMessage,
    status,
    configure,
    pair,
    approve,
    deny,
    unlink,
    handleInbound,
  };
}

export type WhatsAppChannel = ReturnType<typeof createWhatsAppChannel>;
