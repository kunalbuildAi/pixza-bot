import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  EngineModelSelection,
  EngineProject,
  EngineRun,
  EngineScheduledTask,
  EngineSettings,
  EngineThread,
  EngineTurnItem,
} from "./types.mts";

const DEFAULT_SETTINGS: EngineSettings = {
  providerInstances: {
    codex: { driver: "codex", displayName: "Codex", enabled: true, config: { enabled: true } },
    claudeAgent: { driver: "claudeAgent", displayName: "Claude", enabled: true, config: { enabled: true } },
    opencode: { driver: "opencode", displayName: "OpenCode", enabled: true, config: { enabled: true } },
  },
  textGenerators: {},
  mcpServers: {},
  projectSettingsOverrides: {},
  providerModelPreferences: {},
  fallbackModelSelection: null,
  snoozePresets: [],
  enableThreadGroups: true,
};

function nowIso() {
  return new Date().toISOString();
}

export class NativeEngineStore {
  readonly db: DatabaseSync;
  readonly environmentId: string;

  constructor(dbFile: string) {
    mkdirSync(path.dirname(dbFile), { recursive: true });
    this.db = new DatabaseSync(dbFile);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS engine_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        archived_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        json TEXT NOT NULL,
        archived_at TEXT,
        settled_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_threads_project ON threads(project_id);
      CREATE TABLE IF NOT EXISTS thread_items (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_thread_items_thread ON thread_items(thread_id, seq);
      CREATE TABLE IF NOT EXISTS thread_runs (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_thread_runs_thread ON thread_runs(thread_id, seq);
      CREATE TABLE IF NOT EXISTS scheduled_tasks (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS usage_daily (
        day TEXT NOT NULL,
        instance_id TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (day, instance_id, model)
      );
    `);

    const existingId = this.getMeta("environmentId");
    if (existingId) {
      this.environmentId = existingId;
    } else {
      this.environmentId = randomUUID();
      this.setMeta("environmentId", this.environmentId);
    }

    if (!this.getMeta("settings")) {
      this.setMeta("settings", JSON.stringify(DEFAULT_SETTINGS));
    }
  }

  close() {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }

  private getMeta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM engine_meta WHERE key = ?").get(key) as { value?: string } | undefined;
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string) {
    this.db.prepare("INSERT OR REPLACE INTO engine_meta (key, value) VALUES (?, ?)").run(key, value);
  }

  getSettings(): EngineSettings {
    const raw = this.getMeta("settings");
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    try {
      const parsed = JSON.parse(raw) as Partial<EngineSettings>;
      return {
        ...structuredClone(DEFAULT_SETTINGS),
        ...parsed,
        providerInstances: {
          ...(DEFAULT_SETTINGS.providerInstances),
          ...(parsed.providerInstances && typeof parsed.providerInstances === "object" ? parsed.providerInstances : {}),
        },
        textGenerators: parsed.textGenerators && typeof parsed.textGenerators === "object" ? parsed.textGenerators : {},
        mcpServers: parsed.mcpServers && typeof parsed.mcpServers === "object" ? parsed.mcpServers : {},
        projectSettingsOverrides:
          parsed.projectSettingsOverrides && typeof parsed.projectSettingsOverrides === "object" ? parsed.projectSettingsOverrides : {},
        providerModelPreferences:
          parsed.providerModelPreferences && typeof parsed.providerModelPreferences === "object" ? parsed.providerModelPreferences : {},
      };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  updateSettings(patch: Record<string, unknown>): EngineSettings {
    const current = this.getSettings();
    const merged: Record<string, unknown> = { ...current };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      if (
        (k === "mcpServers" || k === "projectSettingsOverrides" || k === "providerInstances" || k === "textGenerators" || k === "providerModelPreferences") &&
        v &&
        typeof v === "object" &&
        !Array.isArray(v)
      ) {
        const baseObj = (merged[k] && typeof merged[k] === "object" ? merged[k] : {}) as Record<string, unknown>;
        const nextObj: Record<string, unknown> = k === "providerInstances" || k === "textGenerators"
          ? { ...(v as Record<string, unknown>) }
          : { ...baseObj, ...(v as Record<string, unknown>) };
        for (const [subKey, subVal] of Object.entries(nextObj)) {
          if (subVal === null) delete nextObj[subKey];
        }
        merged[k] = nextObj;
      } else {
        merged[k] = v;
      }
    }
    this.setMeta("settings", JSON.stringify(merged));
    return this.getSettings();
  }

  listProjects(includeArchived = false): EngineProject[] {
    const rows = (includeArchived
      ? this.db.prepare("SELECT json FROM projects ORDER BY updated_at DESC").all()
      : this.db.prepare("SELECT json FROM projects WHERE archived_at IS NULL ORDER BY updated_at DESC").all()) as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as EngineProject);
  }

  getProject(id: string): EngineProject | null {
    const row = this.db.prepare("SELECT json FROM projects WHERE id = ?").get(id) as { json?: string } | undefined;
    return row?.json ? (JSON.parse(row.json) as EngineProject) : null;
  }

  saveProject(project: EngineProject): EngineProject {
    this.db
      .prepare("INSERT OR REPLACE INTO projects (id, json, archived_at, updated_at) VALUES (?, ?, ?, ?)")
      .run(project.id, JSON.stringify(project), project.archivedAt ?? null, project.updatedAt);
    return project;
  }

  deleteProject(id: string) {
    this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  }

  listThreads(options: { archived?: boolean; settledOnly?: boolean; includeSettled?: boolean } = {}): EngineThread[] {
    let rows: Array<{ json: string }>;
    if (options.archived) {
      rows = this.db.prepare("SELECT json FROM threads WHERE archived_at IS NOT NULL ORDER BY updated_at DESC").all() as Array<{ json: string }>;
    } else if (options.settledOnly) {
      rows = this.db
        .prepare("SELECT json FROM threads WHERE archived_at IS NULL AND settled_at IS NOT NULL ORDER BY settled_at DESC LIMIT 100")
        .all() as Array<{ json: string }>;
    } else if (options.includeSettled) {
      rows = this.db.prepare("SELECT json FROM threads WHERE archived_at IS NULL ORDER BY updated_at DESC").all() as Array<{ json: string }>;
    } else {
      rows = this.db
        .prepare("SELECT json FROM threads WHERE archived_at IS NULL ORDER BY updated_at DESC")
        .all() as Array<{ json: string }>;
    }
    return rows.map((r) => JSON.parse(r.json) as EngineThread).filter((t) => !t.deletedAt);
  }

  getThread(id: string): EngineThread | null {
    const row = this.db.prepare("SELECT json FROM threads WHERE id = ?").get(id) as { json?: string } | undefined;
    if (!row?.json) return null;
    const t = JSON.parse(row.json) as EngineThread;
    return t.deletedAt ? null : t;
  }

  saveThread(thread: EngineThread): EngineThread {
    this.db
      .prepare("INSERT OR REPLACE INTO threads (id, project_id, json, archived_at, settled_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(thread.id, thread.projectId ?? null, JSON.stringify(thread), thread.archivedAt ?? null, thread.settledAt ?? null, thread.updatedAt);
    return thread;
  }

  deleteThread(id: string) {
    this.db.prepare("DELETE FROM thread_items WHERE thread_id = ?").run(id);
    this.db.prepare("DELETE FROM thread_runs WHERE thread_id = ?").run(id);
    this.db.prepare("DELETE FROM threads WHERE id = ?").run(id);
  }

  getThreadItems(threadId: string): EngineTurnItem[] {
    const rows = this.db
      .prepare("SELECT json FROM thread_items WHERE thread_id = ? ORDER BY seq ASC")
      .all(threadId) as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as EngineTurnItem);
  }

  upsertThreadItem(item: EngineTurnItem): number {
    const existing = this.db.prepare("SELECT seq FROM thread_items WHERE id = ?").get(item.id) as { seq?: number } | undefined;
    let seq = existing?.seq;
    if (seq === undefined) {
      const maxRow = this.db
        .prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM thread_items WHERE thread_id = ?")
        .get(item.threadId) as { m: number };
      seq = (maxRow?.m ?? 0) + 1;
    }
    this.db
      .prepare("INSERT OR REPLACE INTO thread_items (id, thread_id, seq, json) VALUES (?, ?, ?, ?)")
      .run(item.id, item.threadId, seq, JSON.stringify(item));
    return seq;
  }

  getThreadRuns(threadId: string): EngineRun[] {
    const rows = this.db
      .prepare("SELECT json FROM thread_runs WHERE thread_id = ? ORDER BY seq ASC")
      .all(threadId) as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as EngineRun);
  }

  upsertThreadRun(run: EngineRun): number {
    const existing = this.db.prepare("SELECT seq FROM thread_runs WHERE id = ?").get(run.id) as { seq?: number } | undefined;
    let seq = existing?.seq;
    if (seq === undefined) {
      const maxRow = this.db
        .prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM thread_runs WHERE thread_id = ?")
        .get(run.threadId) as { m: number };
      seq = (maxRow?.m ?? 0) + 1;
    }
    this.db
      .prepare("INSERT OR REPLACE INTO thread_runs (id, thread_id, seq, json) VALUES (?, ?, ?, ?)")
      .run(run.id, run.threadId, seq, JSON.stringify(run));
    return seq;
  }

  getThreadProjection(threadId: string) {
    const thread = this.getThread(threadId);
    if (!thread) return null;
    const turnItems = this.getThreadItems(threadId);
    const runs = this.getThreadRuns(threadId);
    return {
      thread,
      messages: [],
      runs,
      attempts: [],
      providerTurns: [],
      turnItems,
      visibleTurnItems: turnItems,
    };
  }

  listScheduledTasks(): EngineScheduledTask[] {
    const rows = this.db.prepare("SELECT json FROM scheduled_tasks ORDER BY updated_at DESC").all() as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as EngineScheduledTask);
  }

  getScheduledTask(id: string): EngineScheduledTask | null {
    const row = this.db.prepare("SELECT json FROM scheduled_tasks WHERE id = ?").get(id) as { json?: string } | undefined;
    return row?.json ? (JSON.parse(row.json) as EngineScheduledTask) : null;
  }

  saveScheduledTask(task: EngineScheduledTask) {
    this.db.prepare("INSERT OR REPLACE INTO scheduled_tasks (id, json, updated_at) VALUES (?, ?, ?)").run(task.id, JSON.stringify(task), task.updatedAt);
    return task;
  }

  deleteScheduledTask(id: string) {
    this.db.prepare("DELETE FROM scheduled_tasks WHERE id = ?").run(id);
  }

  recordWebhookDelivery(taskId: string, entry: Record<string, unknown>) {
    const id = String(entry.id ?? randomUUID());
    const at = String(entry.at ?? nowIso());
    this.db
      .prepare("INSERT INTO webhook_deliveries (id, task_id, json, created_at) VALUES (?, ?, ?, ?)")
      .run(id, taskId, JSON.stringify({ ...entry, id, at }), at);
  }

  listWebhookDeliveries(taskId: string, limit = 25): unknown[] {
    const rows = this.db
      .prepare("SELECT json FROM webhook_deliveries WHERE task_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(taskId, limit) as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json));
  }

  recordUsage(instanceId: string, model: string, inputTokens: number, outputTokens: number, cachedTokens = 0, costUsd = 0) {
    const day = nowIso().slice(0, 10);
    this.db
      .prepare(`
        INSERT INTO usage_daily (day, instance_id, model, input_tokens, output_tokens, cached_tokens, cost_usd)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(day, instance_id, model) DO UPDATE SET
          input_tokens = input_tokens + excluded.input_tokens,
          output_tokens = output_tokens + excluded.output_tokens,
          cached_tokens = cached_tokens + excluded.cached_tokens,
          cost_usd = cost_usd + excluded.cost_usd
      `)
      .run(day, instanceId, model, inputTokens, outputTokens, cachedTokens, costUsd);
  }

  getUsageSummary(sinceDay: string, untilDay: string) {
    const rows = this.db
      .prepare("SELECT * FROM usage_daily WHERE day >= ? AND day <= ? ORDER BY day ASC")
      .all(sinceDay, untilDay) as Array<{
      day: string;
      instance_id: string;
      model: string;
      input_tokens: number;
      output_tokens: number;
      cached_tokens: number;
      cost_usd: number;
    }>;
    return {
      buckets: rows.map((r) => ({
        day: r.day,
        instanceId: r.instance_id,
        model: r.model,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        cachedTokens: r.cached_tokens,
        costUsd: r.cost_usd,
      })),
    };
  }

  /** Ensure every existing Bot directory in botsRoot has its Project and Main Thread registered locally. */
  reconcileBotFolders(botsRoot: string) {
    if (!existsSync(botsRoot)) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(botsRoot);
    } catch {
      return;
    }
    const existingProjects = this.listProjects(true);
    const existingThreads = new Set(this.listThreads({ archived: false, includeSettled: true }).map((t) => t.id));
    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      const botDir = path.join(botsRoot, entry);
      const botJsonPath = path.join(botDir, ".bot", "bot.json");
      if (!existsSync(botJsonPath)) continue;
      let bot: { name?: string; projectId?: string | null; mainThreadId?: string | null; model?: EngineModelSelection | null } | null = null;
      try {
        bot = JSON.parse(readFileSync(botJsonPath, "utf8"));
      } catch {
        continue;
      }
      if (!bot) continue;
      const ts = nowIso();
      if (bot.projectId && !existingProjects.some((p) => p.id === bot!.projectId)) {
        this.saveProject({
          id: bot.projectId,
          title: bot.name || entry,
          hasCustomTitle: true,
          workspaceRoot: botDir,
          repositoryIdentity: null,
          defaultModelSelection: bot.model ?? null,
          defaultThreadEnvMode: null,
          autoPull: false,
          faviconPath: null,
          projectIcon: null,
          scripts: [],
          trackedFolders: [],
          pinnedAt: null,
          archivedAt: null,
          createdAt: ts,
          updatedAt: ts,
        });
      }
      if (bot.mainThreadId && !existingThreads.has(bot.mainThreadId)) {
        this.saveThread({
          createdBy: "user",
          creationSource: "web",
          id: bot.mainThreadId,
          projectId: bot.projectId ?? null,
          title: bot.name || entry,
          providerInstanceId: bot.model?.instanceId ?? null,
          modelSelection: bot.model ?? null,
          runtimeMode: "auto",
          interactionMode: "default",
          branch: "main",
          worktreePath: null,
          pullRequests: [],
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: bot.mainThreadId },
          forkedFrom: null,
          activeProviderThreadId: null,
          latestRunId: null,
          latestRunRequestedAt: null,
          latestRunStartedAt: null,
          latestRunCompletedAt: null,
          latestRunStopRequested: false,
          latestRunBackgroundWake: false,
          activeRunId: null,
          activityRunStartedAt: null,
          activityRunStatus: null,
          blockedOnThreadWait: false,
          status: "idle",
          lastError: null,
          lastErrorClass: null,
          lastErrorCode: null,
          usageLimitResetAt: null,
          pendingRuntimeRequest: null,
          pendingGuestMessageCount: 0,
          latestVisibleMessage: null,
          latestUserMessageAt: null,
          latestUserAuthoredMessageAt: null,
          hasActionableProposedPlan: false,
          pendingBackgroundTasks: [],
          providerInstanceHistory: [],
          goal: null,
          itemCount: 0,
          visibleItemCount: 0,
          createdAt: ts,
          updatedAt: ts,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          unsettledAt: null,
          snoozedUntil: null,
          snoozedAt: null,
          limitRecovery: null,
          pinnedAt: null,
          autoSettleDisabledAt: ts,
          pinOrderKey: null,
          lastVisitedAt: null,
          opens: null,
          titleRegeneration: null,
          lastTitleRegeneration: null,
          deletedAt: null,
        });
      }
    }
  }
}
