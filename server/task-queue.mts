import { randomUUID } from "node:crypto";
import type { TaskQueueItem, TaskQueueStatus } from "../shared/phase3.mts";
import type { AuditInput, ThreebotDb } from "./db.mts";
import type { EventStream } from "./routes/events.mts";

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

type Row = {
  id: string;
  bot_slug: string;
  room_id: string | null;
  prompt: string;
  priority: number;
  position: number;
  status: string;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

function toItem(row: Row): TaskQueueItem {
  return {
    id: row.id,
    botSlug: row.bot_slug,
    roomId: row.room_id,
    prompt: row.prompt,
    priority: row.priority,
    position: row.position,
    status: row.status as TaskQueueStatus,
    error: row.error,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export function createTaskQueue({
  db,
  dispatchTask,
  events,
  recordAudit,
  now = () => new Date().toISOString(),
}: {
  db: ThreebotDb;
  dispatchTask: (item: TaskQueueItem) => Promise<void>;
  events?: EventStream;
  recordAudit?: (entry: AuditInput) => void;
  now?: () => string;
}) {
  const activeBots = new Set<string>();
  let draining = false;
  let drainAgain = false;

  const emit = (reason: string) => events?.emit("task-queue", { reason });

  function list(filters?: { botSlug?: string; status?: TaskQueueStatus | "active" }): TaskQueueItem[] {
    let sql = "SELECT * FROM task_queue WHERE 1=1";
    const params: Array<string | number> = [];
    if (filters?.botSlug) {
      sql += " AND bot_slug = ?";
      params.push(filters.botSlug);
    }
    if (filters?.status === "active") {
      sql += " AND status IN ('queued', 'running', 'paused')";
    } else if (filters?.status) {
      sql += " AND status = ?";
      params.push(filters.status);
    }
    sql += " ORDER BY priority DESC, position ASC, created_at ASC";
    const rows = db.raw.prepare(sql).all(...params) as Row[];
    return rows.map(toItem);
  }

  function get(id: string): TaskQueueItem | null {
    const row = db.raw.prepare("SELECT * FROM task_queue WHERE id = ?").get(id) as Row | undefined;
    return row ? toItem(row) : null;
  }

  function recoverStaleRunning(): number {
    const res = db.raw.prepare("UPDATE task_queue SET status = 'queued', started_at = NULL WHERE status = 'running'").run();
    return Number(res.changes);
  }

  async function drain(): Promise<void> {
    if (draining) {
      drainAgain = true;
      return;
    }
    draining = true;
    try {
      do {
        drainAgain = false;
        const candidates = db.raw
          .prepare("SELECT * FROM task_queue WHERE status = 'queued' ORDER BY priority DESC, position ASC, created_at ASC")
          .all() as Row[];

        for (const row of candidates) {
          if (activeBots.has(row.bot_slug)) continue;
          const currentlyRunning = db.raw
            .prepare("SELECT id FROM task_queue WHERE bot_slug = ? AND status = 'running' LIMIT 1")
            .get(row.bot_slug);
          if (currentlyRunning) continue;

          activeBots.add(row.bot_slug);
          const startedAt = now();
          db.raw
            .prepare("UPDATE task_queue SET status = 'running', started_at = ?, error = NULL WHERE id = ? AND status = 'queued'")
            .run(startedAt, row.id);
          emit("started");

          const item = get(row.id)!;
          void dispatchTask(item)
            .then(() => {
              db.raw
                .prepare("UPDATE task_queue SET status = 'done', finished_at = ? WHERE id = ? AND status = 'running'")
                .run(now(), item.id);
              recordAudit?.({ action: "queue.done", botSlug: item.botSlug, target: item.id, status: "ok" });
            })
            .catch((err) => {
              const msg = err instanceof Error ? err.message : "Queued task failed.";
              db.raw
                .prepare("UPDATE task_queue SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'running'")
                .run(msg, now(), item.id);
              recordAudit?.({ action: "queue.failed", botSlug: item.botSlug, target: item.id, status: "error" });
            })
            .finally(() => {
              activeBots.delete(row.bot_slug);
              emit("finished");
              void drain();
            });
        }
      } while (drainAgain);
    } finally {
      draining = false;
    }
  }

  function enqueue(input: { botSlug: string; prompt: string; roomId?: string | null; priority?: number }): TaskQueueItem {
    const botSlug = String(input.botSlug ?? "").trim();
    if (!SLUG_RE.test(botSlug)) throw httpError(400, "Select a valid Bot for this task.");
    const prompt = String(input.prompt ?? "").trim();
    if (!prompt || prompt.length > 20_000) throw httpError(400, "Enter a task prompt (1–20,000 chars).");
    const priority = typeof input.priority === "number" && Number.isInteger(input.priority)
      ? Math.max(-10, Math.min(10, input.priority))
      : 0;
    const roomId = typeof input.roomId === "string" && input.roomId.trim() ? input.roomId.trim() : null;

    const maxPosRow = db.raw.prepare("SELECT COALESCE(MAX(position), 0) AS m FROM task_queue").get() as { m: number };
    const id = `tq_${randomUUID().slice(0, 12)}`;
    const createdAt = now();
    db.raw
      .prepare(
        `INSERT INTO task_queue (id, bot_slug, room_id, prompt, priority, position, status, error, created_at, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, 'queued', NULL, ?, NULL, NULL)`,
      )
      .run(id, botSlug, roomId, prompt, priority, (maxPosRow?.m ?? 0) + 1, createdAt);

    recordAudit?.({ action: "queue.enqueue", botSlug, target: id, status: "ok" });
    emit("enqueued");
    const item = get(id)!;
    void drain();
    return item;
  }

  function pause(id: string): TaskQueueItem {
    const existing = get(id);
    if (!existing) throw httpError(404, "Queued task not found.");
    if (existing.status !== "queued") throw httpError(409, `Cannot pause a task in '${existing.status}' state.`);
    db.raw.prepare("UPDATE task_queue SET status = 'paused' WHERE id = ?").run(id);
    emit("paused");
    return get(id)!;
  }

  function resume(id: string): TaskQueueItem {
    const existing = get(id);
    if (!existing) throw httpError(404, "Queued task not found.");
    if (existing.status !== "paused") throw httpError(409, `Cannot resume a task in '${existing.status}' state.`);
    db.raw.prepare("UPDATE task_queue SET status = 'queued' WHERE id = ?").run(id);
    emit("resumed");
    const updated = get(id)!;
    void drain();
    return updated;
  }

  function move(id: string, direction: "up" | "down"): TaskQueueItem {
    const existing = get(id);
    if (!existing) throw httpError(404, "Queued task not found.");
    if (existing.status !== "queued" && existing.status !== "paused") {
      throw httpError(409, "Only queued or paused tasks can be reordered.");
    }
    const siblings = list({ botSlug: existing.botSlug }).filter((item) => item.status === "queued" || item.status === "paused");
    const idx = siblings.findIndex((item) => item.id === id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (idx >= 0 && swapIdx >= 0 && swapIdx < siblings.length) {
      const other = siblings[swapIdx];
      db.transaction(() => {
        db.raw.prepare("UPDATE task_queue SET position = ?, priority = ? WHERE id = ?").run(other.position, other.priority, existing.id);
        db.raw.prepare("UPDATE task_queue SET position = ?, priority = ? WHERE id = ?").run(existing.position, existing.priority, other.id);
      });
      emit("reordered");
    }
    return get(id)!;
  }

  function reassign(id: string, botSlugInput: string): TaskQueueItem {
    const existing = get(id);
    if (!existing) throw httpError(404, "Queued task not found.");
    if (existing.status !== "queued" && existing.status !== "paused") {
      throw httpError(409, "Only queued or paused tasks can be reassigned.");
    }
    const botSlug = String(botSlugInput ?? "").trim();
    if (!SLUG_RE.test(botSlug)) throw httpError(400, "Select a valid target Bot.");
    db.raw.prepare("UPDATE task_queue SET bot_slug = ? WHERE id = ?").run(botSlug, id);
    recordAudit?.({ action: "queue.reassign", botSlug, target: id, status: "ok" });
    emit("reassigned");
    const updated = get(id)!;
    void drain();
    return updated;
  }

  function cancel(id: string): TaskQueueItem {
    const existing = get(id);
    if (!existing) throw httpError(404, "Queued task not found.");
    if (existing.status === "done" || existing.status === "canceled") return existing;
    db.raw.prepare("UPDATE task_queue SET status = 'canceled', finished_at = ? WHERE id = ?").run(now(), id);
    activeBots.delete(existing.botSlug);
    recordAudit?.({ action: "queue.cancel", botSlug: existing.botSlug, target: id, status: "ok" });
    emit("canceled");
    return get(id)!;
  }

  return { list, get, enqueue, pause, resume, move, reassign, cancel, recoverStaleRunning, drain };
}

export type TaskQueue = ReturnType<typeof createTaskQueue>;
