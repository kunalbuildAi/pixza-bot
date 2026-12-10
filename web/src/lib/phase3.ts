import type {
  FailoverEvent,
  FailoverPolicy,
  ModelTarget,
  TaskQueueItem,
  WhatsAppMode,
  WhatsAppStatus,
} from "../../../shared/phase3.mts";

export type {
  FailoverEvent,
  FailoverPolicy,
  ModelTarget,
  TaskQueueItem,
  WhatsAppMode,
  WhatsAppStatus,
};

async function jsonReq<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: init.body ? { "content-type": "application/json", ...(init.headers ?? {}) } : init.headers,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((body as { error?: string }).error ?? `HTTP ${res.status}`), { status: res.status });
  return body as T;
}

export const failoverApi = {
  status: () =>
    jsonReq<{
      policy: FailoverPolicy;
      cooldowns: Array<{ target: ModelTarget; reason: string; until: string }>;
      recent: FailoverEvent[];
    }>("/api/failover"),
  save: (policy: FailoverPolicy) =>
    jsonReq<{ policy: FailoverPolicy }>("/api/failover", {
      method: "PUT",
      body: JSON.stringify({ policy }),
    }),
  clearCooldowns: () =>
    jsonReq<{ ok: boolean }>("/api/failover/clear-cooldowns", { method: "POST" }),
};

export const taskQueueApi = {
  list: (botSlug?: string) =>
    jsonReq<{ items: TaskQueueItem[] }>(
      `/api/queue${botSlug ? `?botSlug=${encodeURIComponent(botSlug)}` : ""}`,
    ),
  enqueue: (input: { botSlug: string; prompt: string; priority?: number }) =>
    jsonReq<{ item: TaskQueueItem }>("/api/queue", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  pause: (id: string) =>
    jsonReq<{ item: TaskQueueItem }>(`/api/queue/${encodeURIComponent(id)}/pause`, { method: "POST" }),
  resume: (id: string) =>
    jsonReq<{ item: TaskQueueItem }>(`/api/queue/${encodeURIComponent(id)}/resume`, { method: "POST" }),
  move: (id: string, direction: "up" | "down") =>
    jsonReq<{ item: TaskQueueItem }>(`/api/queue/${encodeURIComponent(id)}/move`, {
      method: "POST",
      body: JSON.stringify({ direction }),
    }),
  reassign: (id: string, botSlug: string) =>
    jsonReq<{ item: TaskQueueItem }>(`/api/queue/${encodeURIComponent(id)}/reassign`, {
      method: "POST",
      body: JSON.stringify({ botSlug }),
    }),
  cancel: (id: string) =>
    jsonReq<{ item: TaskQueueItem }>(`/api/queue/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

export const whatsappApi = {
  status: () => jsonReq<WhatsAppStatus>("/api/channels/whatsapp/status"),
  configure: (patch: { mode?: WhatsAppMode; defaultBotSlug?: string | null }) =>
    jsonReq<WhatsAppStatus>("/api/channels/whatsapp/config", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),
  pair: (opts: { method: "qr" | "code"; phoneNumber?: string }) =>
    jsonReq<WhatsAppStatus>("/api/channels/whatsapp/pair", {
      method: "POST",
      body: JSON.stringify(opts),
    }),
  approve: (opts: { senderId: string; code: string; botSlug?: string | null }) =>
    jsonReq<{ approved: true }>("/api/channels/whatsapp/approve", {
      method: "POST",
      body: JSON.stringify(opts),
    }),
  deny: (senderId: string) =>
    jsonReq<{ removed: boolean }>(`/api/channels/whatsapp/allowlist?senderId=${encodeURIComponent(senderId)}`, {
      method: "DELETE",
    }),
  unlink: () => jsonReq<{ ok: boolean }>("/api/channels/whatsapp", { method: "DELETE" }),
};
