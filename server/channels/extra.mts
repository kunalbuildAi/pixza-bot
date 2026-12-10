import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ExtraChannelId, ExtraChannelState } from "../../shared/phase4.mts";
import type { ChannelAdapter, ChannelInboundMessage } from "./types.mts";
import type { ThreebotDb } from "../db.mts";
import type { GatewayEventName } from "../routes/events.mts";

type StoredChannelConfig = {
  token?: string;
  webhookUrl?: string;
  defaultBotSlug?: string | null;
  enabled?: boolean;
};

type ExtraConfigMap = Partial<Record<ExtraChannelId, StoredChannelConfig>>;

const CHANNEL_META: Readonly<Record<ExtraChannelId, string>> = {
  telegram: "Telegram Bot API",
  slack: "Slack App / Webhook",
  discord: "Discord Bot / Webhook",
};

/**
 * Pluggable Telegram / Slack / Discord adapter manager (F5 channel slots).
 * Persists credentials on disk under `appDir/channels-extra.json` (0600) and supports polling Telegram or webhook relays.
 */
export function createExtraChannels({
  db: _db,
  appDir,
  routeToBot,
  events,
  recordAudit,
}: {
  db: ThreebotDb;
  appDir: string;
  routeToBot: (opts: { botSlug: string; text: string }) => Promise<{ reply?: string }>;
  events?: { emit: (topic: GatewayEventName, data?: unknown) => void };
  recordAudit?: (entry: { botSlug?: string | null; action: string; status?: "ok" | "error" | "denied"; details?: Record<string, unknown> }) => void;
}) {
  const cfgFile = path.join(appDir, "channels-extra.json");
  let config: ExtraConfigMap = {};
  let telegramTimer: ReturnType<typeof setInterval> | null = null;
  let telegramOffset = 0;
  const runtimeState: Record<ExtraChannelId, { connected: boolean; lastError: string | null }> = {
    telegram: { connected: false, lastError: null },
    slack: { connected: false, lastError: null },
    discord: { connected: false, lastError: null },
  };
  const listeners = new Map<ExtraChannelId, Set<(msg: ChannelInboundMessage) => void | Promise<void>>>();

  function load() {
    try {
      if (existsSync(cfgFile)) config = JSON.parse(readFileSync(cfgFile, "utf8")) as ExtraConfigMap;
    } catch {
      config = {};
    }
  }

  function save() {
    mkdirSync(path.dirname(cfgFile), { recursive: true });
    writeFileSync(cfgFile, JSON.stringify(config, null, 2), { mode: 0o600 });
  }

  load();

  function stopTelegramPoll() {
    if (telegramTimer) {
      clearInterval(telegramTimer);
      telegramTimer = null;
    }
    runtimeState.telegram.connected = false;
  }

  async function pollTelegramOnce() {
    const token = config.telegram?.token?.trim();
    if (!token || !config.telegram?.enabled) return;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?offset=${telegramOffset}&timeout=1`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`Telegram HTTP ${res.status}`);
      const data = (await res.json()) as { ok?: boolean; result?: Array<{ update_id: number; message?: { chat?: { id?: number }; from?: { username?: string; first_name?: string }; text?: string; date?: number } }> };
      runtimeState.telegram = { connected: Boolean(data.ok), lastError: data.ok ? null : "Invalid Telegram response" };
      for (const upd of data.result ?? []) {
        telegramOffset = Math.max(telegramOffset, upd.update_id + 1);
        const text = upd.message?.text?.trim();
        const chatId = upd.message?.chat?.id;
        if (!text || chatId === undefined) continue;
        const msg: ChannelInboundMessage = {
          channel: "telegram",
          senderId: String(chatId),
          senderName: upd.message?.from?.username || upd.message?.from?.first_name,
          text,
          receivedAt: new Date().toISOString(),
        };
        for (const fn of listeners.get("telegram") ?? []) await fn(msg);
        const targetBot = config.telegram?.defaultBotSlug;
        if (targetBot) {
          const routed = await routeToBot({ botSlug: targetBot, text: `[Telegram ${msg.senderName ?? chatId}] ${text}` });
          if (routed.reply) await adapter("telegram").sendMessage(String(chatId), routed.reply);
        }
      }
    } catch (error) {
      runtimeState.telegram = { connected: false, lastError: error instanceof Error ? error.message : "Telegram polling error" };
    }
  }

  function adapter(id: ExtraChannelId): ChannelAdapter {
    return {
      id,
      async start() {
        const entry = config[id];
        if (!entry?.enabled) return;
        if (id === "telegram" && entry.token) {
          runtimeState.telegram = { connected: true, lastError: null };
          if (!telegramTimer) {
            telegramTimer = setInterval(() => { void pollTelegramOnce(); }, 5000);
            telegramTimer.unref?.();
          }
        } else if ((id === "slack" || id === "discord") && (entry.webhookUrl || entry.token)) {
          runtimeState[id] = { connected: true, lastError: null };
        }
      },
      async stop() {
        if (id === "telegram") stopTelegramPoll();
        runtimeState[id].connected = false;
      },
      async sendMessage(recipientId: string, text: string) {
        const entry = config[id];
        if (!entry) throw new Error(`${CHANNEL_META[id]} is not configured.`);
        if (id === "telegram" && entry.token) {
          const res = await fetch(`https://api.telegram.org/bot${entry.token}/sendMessage`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ chat_id: recipientId, text }),
          });
          if (!res.ok) throw new Error(`Telegram send failed (${res.status})`);
          return;
        }
        if ((id === "slack" || id === "discord") && entry.webhookUrl) {
          const payload = id === "slack" ? { text } : { content: text.slice(0, 2000) };
          const res = await fetch(entry.webhookUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (!res.ok) throw new Error(`${CHANNEL_META[id]} webhook failed (${res.status})`);
          return;
        }
        throw new Error(`${CHANNEL_META[id]} needs a webhook URL or token.`);
      },
      onMessage(handler) {
        let set = listeners.get(id);
        if (!set) {
          set = new Set();
          listeners.set(id, set);
        }
        set.add(handler);
        return () => set.delete(handler);
      },
    };
  }

  function listStates(): ExtraChannelState[] {
    return (["telegram", "slack", "discord"] as ExtraChannelId[]).map((id) => {
      const c = config[id] ?? {};
      const configured = Boolean((c.token && c.token.trim()) || (c.webhookUrl && c.webhookUrl.trim()));
      const connected = Boolean(c.enabled && configured && runtimeState[id].connected);
      return {
        id,
        label: CHANNEL_META[id],
        configured,
        connected,
        statusText: connected ? "Connected" : configured ? (c.enabled ? "Configured" : "Disabled") : "Not configured",
        defaultBotSlug: c.defaultBotSlug ?? null,
        lastError: runtimeState[id].lastError,
      };
    });
  }

  async function configure(
    id: ExtraChannelId,
    patch: { token?: string; webhookUrl?: string; defaultBotSlug?: string | null; enabled?: boolean },
  ) {
    const prev = config[id] ?? {};
    const next: StoredChannelConfig = {
      ...prev,
      ...(typeof patch.token === "string" ? (patch.token.trim() ? { token: patch.token.trim() } : { token: undefined }) : {}),
      ...(typeof patch.webhookUrl === "string" ? (patch.webhookUrl.trim() ? { webhookUrl: patch.webhookUrl.trim() } : { webhookUrl: undefined }) : {}),
      ...("defaultBotSlug" in patch ? { defaultBotSlug: patch.defaultBotSlug } : {}),
      enabled: patch.enabled !== undefined ? patch.enabled : (prev.enabled ?? true),
    };
    config[id] = next;
    save();
    await adapter(id).stop();
    if (next.enabled) await adapter(id).start();
    recordAudit?.({ action: `channel.${id}.configured`, status: "ok", details: { enabled: Boolean(next.enabled) } });
    events?.emit("channels", { id, action: "configured" });
    return listStates();
  }

  async function disconnect(id: ExtraChannelId) {
    delete config[id];
    save();
    await adapter(id).stop();
    runtimeState[id] = { connected: false, lastError: null };
    events?.emit("channels", { id, action: "disconnected" });
    return listStates();
  }

  async function startEnabled() {
    for (const id of ["telegram", "slack", "discord"] as ExtraChannelId[]) {
      if (config[id]?.enabled) await adapter(id).start();
    }
  }

  async function stopAll() {
    for (const id of ["telegram", "slack", "discord"] as ExtraChannelId[]) {
      await adapter(id).stop();
    }
  }

  return { adapter, listStates, configure, disconnect, startEnabled, stopAll };
}

export type ExtraChannelsManager = ReturnType<typeof createExtraChannels>;
