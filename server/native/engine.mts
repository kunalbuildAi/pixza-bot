import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { createNativeBrowserService } from "./browser.mts";
import { buildProviderCatalog, startNativeTurn, type ActiveTurnHandle } from "./drivers.mts";
import { NativeEngineStore } from "./store.mts";
import type { EngineModelSelection, EngineProject, EngineRun, EngineScheduledTask, EngineThread, EngineTurnItem } from "./types.mts";

export type NativeEngineOptions = {
  host?: string;
  port?: number;
  token: string;
  dataRoot: string;
  botsRoot: string;
  onLog?: (line: string) => void;
};

export type NativeEngineServer = {
  url: string;
  port: number;
  environmentId: string;
  stop: () => Promise<void>;
};

const CAPABILITIES = {
  repositoryIdentity: true,
  connectionProbe: true,
  accessTokenRenewal: true,
  attachmentUploads: true,
  questionAttachments: true,
  fileAttachments: { maxUploadBytes: 52_428_800 },
  sideChats: true,
  inlineMessageContext: true,
  threadSettlement: true,
  threadAutoSettlement: true,
  threadAutoSettlementScope: true,
  threadRestartContinuation: true,
  projectSettingsOverrides: true,
  projectProviderInstanceOverrides: true,
  threadSnooze: true,
  threadForceStop: true,
  modelCatalogRefresh: true,
  threadPinning: true,
  threadAutoSettleOptOut: true,
  threadVisitedTracking: true,
  threadStop: true,
  commandOutputStreaming: true,
  serverBrowser: true,
  peerLinks: false,
  linkThreadStream: false,
  threadImport: false,
  oneTimeSchedules: true,
  freshContext: true,
  scheduledTaskThreadModes: true,
  voiceTranscription: false,
  cloudVoiceTranscription: true,
  shellThreadFamilies: true,
  shellOlderSettled: true,
  threadResumeCompletionMarker: true,
  threadSnapshotPagination: true,
  htmlPreviewTheme: true,
};

function nowIso() {
  return new Date().toISOString();
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function listProjectFiles(root: string, limit = 500): Array<{ path: string; kind: "file" | "directory" }> {
  if (!root || !existsSync(root)) return [];
  const results: Array<{ path: string; kind: "file" | "directory" }> = [];
  const walk = (dir: string, relBase: string) => {
    if (results.length >= limit) return;
    let items;
    try {
      items = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (results.length >= limit) return;
      if (item.name === ".git" || item.name === "node_modules") continue;
      const rel = relBase ? `${relBase}/${item.name}` : item.name;
      if (item.isDirectory()) {
        results.push({ path: rel, kind: "directory" });
        walk(path.join(dir, item.name), rel);
      } else {
        results.push({ path: rel, kind: "file" });
      }
    }
  };
  walk(root, "");
  return results;
}

function makeThreadDefaults(params: {
  id?: string;
  projectId: string | null;
  title?: string | null;
  modelSelection?: EngineModelSelection | null;
  runtimeMode?: string;
  interactionMode?: string;
  branch?: string | null;
  worktreePath?: string | null;
  createdBy?: "user" | "agent" | "system";
  creationSource?: "web" | "mobile" | "mcp" | "provider" | "server";
  parentThreadId?: string | null;
  relationshipToParent?: "subagent" | "side_chat" | "fork" | null;
}): EngineThread {
  const id = params.id ?? randomUUID();
  const ts = nowIso();
  const rootThreadId = params.parentThreadId ?? id;
  return {
    createdBy: params.createdBy ?? "user",
    creationSource: params.creationSource ?? "web",
    id,
    projectId: params.projectId,
    title: params.title ?? null,
    providerInstanceId: params.modelSelection?.instanceId ?? null,
    modelSelection: params.modelSelection ?? null,
    runtimeMode: params.runtimeMode ?? "auto",
    interactionMode: params.interactionMode ?? "default",
    branch: params.branch ?? "main",
    worktreePath: params.worktreePath ?? null,
    pullRequests: [],
    lineage: {
      parentThreadId: params.parentThreadId ?? null,
      relationshipToParent: params.relationshipToParent ?? null,
      rootThreadId,
    },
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
    group: null,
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
    autoSettleDisabledAt: null,
    pinOrderKey: null,
    lastVisitedAt: null,
    opens: null,
    titleRegeneration: null,
    lastTitleRegeneration: null,
    deletedAt: null,
  };
}

export async function startNativePixzaEngine(options: NativeEngineOptions): Promise<NativeEngineServer> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 0;
  const appDir = path.join(options.botsRoot, ".botapp");
  const store = new NativeEngineStore(path.join(appDir, "native-engine.db"));
  store.reconcileBotFolders(options.botsRoot);
  const browser = createNativeBrowserService(appDir);

  const tickets = new Map<string, number>();
  const activeRuns = new Map<string, ActiveTurnHandle>();
  const shellSubs = new Set<(event: Record<string, unknown>) => void>();
  const threadSubs = new Map<string, Set<(event: Record<string, unknown>) => void>>();
  const taskSubs = new Set<(event: Record<string, unknown>) => void>();
  let threadSeq = 1;

  const emitShell = (event: Record<string, unknown>) => {
    for (const cb of shellSubs) {
      try { cb(event); } catch {}
    }
  };

  const emitThread = (threadId: string, event: Record<string, unknown>) => {
    const subs = threadSubs.get(threadId);
    if (!subs) return;
    for (const cb of subs) {
      try { cb(event); } catch {}
    }
  };

  const emitTasks = () => {
    const tasks = store.listScheduledTasks();
    for (const cb of taskSubs) {
      try { cb({ tasks }); } catch {}
    }
  };

  const isAuthorized = (req: IncomingMessage, url: URL): boolean => {
    const auth = req.headers.authorization ?? "";
    if (auth === `Bearer ${options.token}`) return true;
    const ticket = url.searchParams.get("wsTicket");
    if (ticket && tickets.has(ticket)) {
      const exp = tickets.get(ticket)!;
      tickets.delete(ticket);
      if (exp > Date.now()) return true;
    }
    return false;
  };

  const descriptorPayload = () => ({
    environmentId: store.environmentId,
    label: os.hostname() || "Pixza Engine",
    platform: { os: process.platform === "win32" ? "windows" : process.platform, arch: process.arch },
    serverVersion: "0.1.40-native",
    orchestrationProtocolVersion: 2,
    databaseMigration: 133,
    capabilities: CAPABILITIES,
  });

  async function buildConfig() {
    const settings = store.getSettings();
    const providers = await buildProviderCatalog(settings);
    return {
      environment: descriptorPayload(),
      auth: { authenticated: true },
      cwd: options.botsRoot,
      hostname: os.hostname(),
      providers,
      settings,
      shellOlderSettled: true,
      shellThreadFamilies: true,
      threadResumeCompletionMarker: true,
      threadSnapshotPagination: true,
      threadFind: true,
      featureFlags: {},
      serverTime: nowIso(),
    };
  }

  function mutateProject(cmd: Record<string, any>) {
    const ts = nowIso();
    if (cmd.type === "project.create") {
      const workspaceRoot = String(cmd.workspaceRoot ?? options.botsRoot);
      if (cmd.createWorkspaceRootIfMissing && workspaceRoot) {
        mkdirSync(workspaceRoot, { recursive: true });
      }
      const project: EngineProject = {
        id: String(cmd.projectId ?? randomUUID()),
        title: String(cmd.title ?? path.basename(workspaceRoot ?? "Bot") ?? "Project"),
        hasCustomTitle: Boolean(cmd.title),
        workspaceRoot,
        repositoryIdentity: null,
        defaultModelSelection: (cmd.defaultModelSelection as EngineModelSelection | null) ?? null,
        defaultThreadEnvMode: (cmd.defaultThreadEnvMode as string | null) ?? null,
        autoPull: false,
        faviconPath: null,
        projectIcon: null,
        scripts: [],
        trackedFolders: [],
        pinnedAt: null,
        archivedAt: null,
        createdAt: ts,
        updatedAt: ts,
      };
      store.saveProject(project);
      emitShell({ kind: "project.updated", project });
      return { project };
    }
    if (cmd.type === "project.update") {
      const existing = store.getProject(String(cmd.projectId ?? ""));
      if (!existing) throw new Error("Project not found");
      const updated: EngineProject = {
        ...existing,
        ...(typeof cmd.title === "string" ? { title: cmd.title, hasCustomTitle: true } : {}),
        ...(cmd.faviconPath !== undefined ? { faviconPath: cmd.faviconPath } : {}),
        ...(cmd.defaultModelSelection !== undefined ? { defaultModelSelection: cmd.defaultModelSelection } : {}),
        ...(cmd.pinnedAt !== undefined ? { pinnedAt: cmd.pinnedAt } : {}),
        ...(cmd.archivedAt !== undefined ? { archivedAt: cmd.archivedAt } : {}),
        updatedAt: ts,
      };
      store.saveProject(updated);
      emitShell({ kind: "project.updated", project: updated });
      return { project: updated };
    }
    if (cmd.type === "project.delete") {
      const pid = String(cmd.projectId ?? "");
      for (const t of store.listThreads({ includeSettled: true })) {
        if (t.projectId === pid) {
          activeRuns.get(t.id)?.abort();
          store.deleteThread(t.id);
          emitShell({ kind: "thread.removed", threadId: t.id });
        }
      }
      store.deleteProject(pid);
      emitShell({ kind: "project.removed", projectId: pid });
      return { deleted: true };
    }
    throw new Error(`Unsupported project mutation: ${String(cmd.type)}`);
  }

  function appendAndBroadcastItem(item: EngineTurnItem) {
    store.upsertThreadItem(item);
    const seq = ++threadSeq;
    emitThread(item.threadId, { kind: "event", sequence: seq, event: { type: "turn-item.updated", payload: item } });
  }

  function emitRunEvent(run: EngineRun, type: "run.created" | "run.updated") {
    store.upsertThreadRun(run);
    const seq = ++threadSeq;
    emitThread(run.threadId, { kind: "event", sequence: seq, event: { type, payload: run } });
  }

  async function dispatchMessageTurn(thread: EngineThread, cmd: Record<string, any>) {
    const ts = nowIso();
    const prompt = String(cmd.text ?? "");
    const userItemId = String(cmd.messageId ?? randomUUID());
    const runId = String(cmd.runId ?? randomUUID());
    const existingItems = store.getThreadItems(thread.id);
    const existingRuns = store.getThreadRuns(thread.id);

    const project = thread.projectId ? store.getProject(thread.projectId) : null;
    const cwd = thread.worktreePath || project?.workspaceRoot || options.botsRoot;
    const settings = store.getSettings();
    const selection: EngineModelSelection =
      (cmd.modelSelection as EngineModelSelection | undefined) ??
      thread.modelSelection ??
      project?.defaultModelSelection ??
      settings.fallbackModelSelection ??
      { instanceId: "claudeAgent", model: "claude-sonnet-4-6" };

    const history = existingItems
      .filter((it) => it.type === "user_message" || it.type === "assistant_message" || it.type === "agent_message")
      .map((it) => ({
        role: (it.type === "user_message" ? "user" : "assistant") as "user" | "assistant",
        content: String(it.text ?? ""),
      }))
      .filter((m) => m.content.length > 0);

    const userItem: EngineTurnItem = {
      id: userItemId,
      messageId: userItemId,
      threadId: thread.id,
      runId,
      ordinal: existingItems.length + 1,
      status: "completed",
      title: null,
      type: "user_message",
      text: prompt,
      attachments: Array.isArray(cmd.attachments) ? cmd.attachments : [],
      startedAt: ts,
      completedAt: ts,
      updatedAt: ts,
      parentItemId: null,
    };
    appendAndBroadcastItem(userItem);

    const run: EngineRun = {
      id: runId,
      threadId: thread.id,
      ordinal: existingRuns.length + 1,
      userMessageId: userItemId,
      status: "running",
      requestedAt: ts,
      startedAt: ts,
      completedAt: null,
      modelSelection: selection,
      errorMessage: null,
    };
    emitRunEvent(run, "run.created");

    const assistantItemId = randomUUID();
    const assistantItem: EngineTurnItem = {
      id: assistantItemId,
      threadId: thread.id,
      runId,
      ordinal: existingItems.length + 2,
      status: "running",
      title: null,
      type: "assistant_message",
      text: "",
      streaming: true,
      startedAt: ts,
      completedAt: null,
      updatedAt: ts,
      parentItemId: userItemId,
    };
    appendAndBroadcastItem(assistantItem);

    const runningThread: EngineThread = {
      ...thread,
      modelSelection: selection,
      providerInstanceId: selection.instanceId,
      activeRunId: runId,
      latestRunId: runId,
      latestRunRequestedAt: ts,
      latestRunStartedAt: ts,
      activityRunStartedAt: ts,
      activityRunStatus: "running",
      status: "running",
      lastError: null,
      latestUserMessageAt: ts,
      latestUserAuthoredMessageAt: cmd.createdBy === "user" ? ts : thread.latestUserAuthoredMessageAt,
      itemCount: existingItems.length + 2,
      visibleItemCount: existingItems.length + 2,
      updatedAt: ts,
    };
    store.saveThread(runningThread);
    emitShell({ kind: "thread.updated", thread: runningThread });

    activeRuns.get(thread.id)?.abort();
    let activeToolItem: EngineTurnItem | null = null;
    const finishActiveTool = (at: string) => {
      if (!activeToolItem || activeToolItem.status !== "running") return;
      activeToolItem = { ...activeToolItem, status: "completed", completedAt: at, updatedAt: at };
      appendAndBroadcastItem(activeToolItem);
    };
    const handle = startNativeTurn({
      prompt,
      history,
      cwd,
      selection,
      settings,
      providerSessionId: thread.activeProviderThreadId,
      runtimeMode: thread.runtimeMode,
      callbacks: {
        onStatus: (toolOrPhase) => {
          const tsNow = nowIso();
          finishActiveTool(tsNow);
          activeToolItem = {
            id: randomUUID(),
            threadId: thread.id,
            runId,
            ordinal: existingItems.length + 3,
            status: "running",
            title: toolOrPhase,
            type: "dynamic_tool",
            toolName: toolOrPhase,
            startedAt: tsNow,
            completedAt: null,
            updatedAt: tsNow,
            parentItemId: userItemId,
          };
          appendAndBroadcastItem(activeToolItem);
        },
        onDelta: (partialText) => {
          finishActiveTool(nowIso());
          const updatedItem: EngineTurnItem = {
            ...assistantItem,
            text: partialText,
            streaming: true,
            updatedAt: nowIso(),
          };
          appendAndBroadcastItem(updatedItem);
        },
      },
    });
    activeRuns.set(thread.id, handle);

    void handle.done
      .then(({ assistantText, providerSessionId }) => {
        if (activeRuns.get(thread.id) === handle) activeRuns.delete(thread.id);
        const doneAt = nowIso();
        finishActiveTool(doneAt);
        appendAndBroadcastItem({
          ...assistantItem,
          status: "completed",
          text: assistantText,
          streaming: false,
          completedAt: doneAt,
          updatedAt: doneAt,
        });
        emitRunEvent({ ...run, status: "completed", completedAt: doneAt }, "run.updated");
        const latest = store.getThread(thread.id) ?? runningThread;
        const doneThread: EngineThread = {
          ...latest,
          activeProviderThreadId: providerSessionId ?? latest.activeProviderThreadId,
          activeRunId: null,
          activityRunStatus: "completed",
          status: "completed",
          latestRunCompletedAt: doneAt,
          latestVisibleMessage: assistantText.slice(0, 240),
          updatedAt: doneAt,
        };
        store.saveThread(doneThread);
        store.recordUsage(selection.instanceId, selection.model, Math.ceil(prompt.length / 4), Math.ceil(assistantText.length / 4));
        emitShell({ kind: "thread.updated", thread: doneThread });
      })
      .catch((err) => {
        if (activeRuns.get(thread.id) === handle) activeRuns.delete(thread.id);
        const errAt = nowIso();
        finishActiveTool(errAt);
        const errMsg = err instanceof Error ? err.message : String(err);
        appendAndBroadcastItem({
          ...assistantItem,
          status: "failed",
          text: assistantItem.text || `Error: ${errMsg}`,
          streaming: false,
          completedAt: errAt,
          updatedAt: errAt,
        });
        emitRunEvent({ ...run, status: "failed", completedAt: errAt, errorMessage: errMsg }, "run.updated");
        const latest = store.getThread(thread.id) ?? runningThread;
        const failedThread: EngineThread = {
          ...latest,
          activeRunId: null,
          activityRunStatus: "failed",
          status: "failed",
          lastError: errMsg,
          latestRunCompletedAt: errAt,
          updatedAt: errAt,
        };
        store.saveThread(failedThread);
        emitShell({ kind: "thread.updated", thread: failedThread });
      });

    return { runId, messageId: userItemId };
  }

  async function dispatchOrchestrationCommand(cmd: Record<string, any>) {
    const type = String(cmd.type ?? "");
    const ts = nowIso();

    if (type.startsWith("project.")) return mutateProject(cmd);

    if (type === "thread.create" || type === "thread.launch") {
      const thread = makeThreadDefaults({
        id: typeof cmd.threadId === "string" ? cmd.threadId : randomUUID(),
        projectId: typeof cmd.projectId === "string" ? cmd.projectId : null,
        title: typeof cmd.title === "string" ? cmd.title : null,
        modelSelection: (cmd.modelSelection as EngineModelSelection | null) ?? null,
        runtimeMode: typeof cmd.runtimeMode === "string" ? cmd.runtimeMode : "auto",
        interactionMode: typeof cmd.interactionMode === "string" ? cmd.interactionMode : "default",
        branch: typeof cmd.branch === "string" ? cmd.branch : "main",
        worktreePath: typeof cmd.worktreePath === "string" ? cmd.worktreePath : null,
        createdBy: cmd.createdBy ?? "user",
        creationSource: cmd.creationSource ?? "web",
        parentThreadId: typeof cmd.parentThreadId === "string" ? cmd.parentThreadId : null,
        relationshipToParent: cmd.relationshipToParent ?? null,
      });
      store.saveThread(thread);
      emitShell({ kind: "thread.updated", thread });
      if (typeof cmd.prompt === "string" && cmd.prompt.trim()) {
        await dispatchMessageTurn(thread, { text: cmd.prompt, createdBy: cmd.createdBy ?? "user", modelSelection: thread.modelSelection });
      }
      return { thread };
    }

    if (type === "thread.fork") {
      const source = store.getThread(String(cmd.sourceThreadId ?? ""));
      const target = makeThreadDefaults({
        id: typeof cmd.targetThreadId === "string" ? cmd.targetThreadId : randomUUID(),
        projectId: source?.projectId ?? null,
        title: typeof cmd.title === "string" ? cmd.title : source?.title ?? "Side chat",
        modelSelection: source?.modelSelection ?? null,
        runtimeMode: source?.runtimeMode ?? "auto",
        createdBy: cmd.createdBy ?? "user",
        creationSource: cmd.creationSource ?? "web",
        parentThreadId: source?.id ?? null,
        relationshipToParent: cmd.sideChat ? "side_chat" : "fork",
      });
      store.saveThread(target);
      emitShell({ kind: "thread.updated", thread: target });
      return { thread: target };
    }

    const threadId = String(cmd.threadId ?? cmd.sourceThreadId ?? "");
    const existing = threadId ? store.getThread(threadId) : null;

    if (type === "thread.delete") {
      if (existing) {
        activeRuns.get(existing.id)?.abort();
        store.deleteThread(existing.id);
        emitShell({ kind: "thread.removed", threadId: existing.id });
      }
      return { deleted: true };
    }

    if (!existing) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    if (type === "message.dispatch") {
      return await dispatchMessageTurn(existing, cmd);
    }

    if (type === "thread.stop" || type === "run.interrupt") {
      activeRuns.get(existing.id)?.abort();
      activeRuns.delete(existing.id);
      if (existing.activeRunId) {
        const activeRunObj = store.getThreadRuns(existing.id).find((r) => r.id === existing.activeRunId);
        if (activeRunObj) {
          emitRunEvent({ ...activeRunObj, status: "interrupted", completedAt: ts }, "run.updated");
        }
      }
      const stopped: EngineThread = { ...existing, activeRunId: null, activityRunStatus: "idle", status: "idle", updatedAt: ts };
      store.saveThread(stopped);
      emitShell({ kind: "thread.updated", thread: stopped });
      return { stopped: true };
    }

    if (type === "thread.archive") {
      const archived: EngineThread = { ...existing, archivedAt: cmd.archived === false ? null : ts, updatedAt: ts };
      store.saveThread(archived);
      emitShell({ kind: "thread.updated", thread: archived, ...(archived.archivedAt ? { location: "archive" } : {}) });
      return { thread: archived };
    }

    if (type === "thread.settle") {
      const settled = cmd.settled === false ? null : ts;
      const next: EngineThread = { ...existing, settledAt: settled, unsettledAt: settled ? null : ts, updatedAt: ts };
      store.saveThread(next);
      emitShell({ kind: "thread.updated", thread: next });
      return { thread: next };
    }

    if (type === "thread.auto-settle.set") {
      const next: EngineThread = { ...existing, autoSettleDisabledAt: cmd.disabled ? ts : null, updatedAt: ts };
      store.saveThread(next);
      emitShell({ kind: "thread.updated", thread: next });
      return { thread: next };
    }

    if (type === "thread.model-selection.set") {
      const next: EngineThread = {
        ...existing,
        modelSelection: cmd.modelSelection ?? null,
        providerInstanceId: cmd.modelSelection?.instanceId ?? existing.providerInstanceId,
        updatedAt: ts,
      };
      store.saveThread(next);
      emitShell({ kind: "thread.updated", thread: next });
      return { thread: next };
    }

    if (type === "thread.runtime-mode.set") {
      const next: EngineThread = { ...existing, runtimeMode: String(cmd.runtimeMode ?? "auto"), updatedAt: ts };
      store.saveThread(next);
      emitShell({ kind: "thread.updated", thread: next });
      return { thread: next };
    }

    if (type === "thread.group.set") {
      const next: EngineThread = { ...existing, group: cmd.group ?? null, updatedAt: ts };
      store.saveThread(next);
      emitShell({ kind: "thread.updated", thread: next });
      return { thread: next };
    }

    if (type === "thread.visit") {
      const next: EngineThread = { ...existing, lastVisitedAt: ts };
      store.saveThread(next);
      emitShell({ kind: "thread.updated", thread: next });
      return { thread: next };
    }

    if (type === "thread.mark-unread" || type === "thread.user-input.dismiss" || type === "runtime-request.respond") {
      const next: EngineThread = {
        ...existing,
        pendingRuntimeRequest: type === "runtime-request.respond" || type === "thread.user-input.dismiss" ? null : existing.pendingRuntimeRequest,
        updatedAt: ts,
      };
      store.saveThread(next);
      emitShell({ kind: "thread.updated", thread: next });
      return { ok: true };
    }

    if (type === "thread.merge_back") {
      activeRuns.get(existing.id)?.abort();
      store.deleteThread(existing.id);
      emitShell({ kind: "thread.removed", threadId: existing.id });
      return { merged: true };
    }

    return { ok: true };
  }

  async function handleUnaryRpc(tag: string, payload: Record<string, any> = {}): Promise<any> {
    switch (tag) {
      case "server.getConfig":
        return await buildConfig();
      case "server.getSettings":
        return store.getSettings();
      case "server.updateSettings": {
        const settings = store.updateSettings((payload.patch as Record<string, unknown>) ?? {});
        return settings;
      }
      case "server.refreshProviders":
        return await buildConfig();
      case "server.getUsageSummary":
        return store.getUsageSummary(String(payload.sinceDay ?? "2020-01-01"), String(payload.untilDay ?? "2099-12-31"));

      case "projects.listEntries": {
        const cwd = String(payload.cwd ?? options.botsRoot);
        return { entries: listProjectFiles(cwd, 500), truncated: false };
      }
      case "projects.searchEntries": {
        const cwd = String(payload.cwd ?? options.botsRoot);
        const query = String(payload.query ?? "").toLowerCase();
        const limit = Number(payload.limit ?? 50);
        const entries = listProjectFiles(cwd, 1000)
          .filter((e) => !query || e.path.toLowerCase().includes(query))
          .slice(0, limit);
        return { entries, truncated: false };
      }
      case "projects.readFile": {
        const cwd = path.resolve(String(payload.cwd ?? options.botsRoot));
        const rel = String(payload.relativePath ?? "");
        const target = path.resolve(cwd, rel);
        if (!target.startsWith(cwd + path.sep) && target !== cwd) throw new Error("Path outside project root");
        const content = await fs.readFile(target, "utf8");
        return { content };
      }
      case "projects.searchContents": {
        return { matches: [], truncated: false };
      }
      case "projects.mutate":
        return mutateProject(payload);

      case "orchestration.dispatchCommand":
        return await dispatchOrchestrationCommand(payload);
      case "orchestration.launchThread":
        return await dispatchOrchestrationCommand({ ...payload, type: "thread.launch" });
      case "orchestration.forceStopThread":
        return await dispatchOrchestrationCommand({ type: "thread.stop", threadId: payload.threadId });
      case "orchestration.getShellSnapshot":
        return { projects: store.listProjects(false), threads: store.listThreads({ archived: false }) };
      case "orchestration.getArchivedShellSnapshot":
        return { projects: store.listProjects(true).filter((p) => Boolean(p.archivedAt)), threads: store.listThreads({ archived: true }) };
      case "orchestration.getOlderSettledThreads":
        return { threads: store.listThreads({ settledOnly: true }) };
      case "orchestration.getThreadProjection":
        return store.getThreadProjection(String(payload.threadId ?? ""));
      case "orchestration.getThreadFamily": {
        const tid = String(payload.threadId ?? "");
        const all = store.listThreads({ includeSettled: true });
        return { threads: all.filter((t) => t.id === tid || t.lineage.parentThreadId === tid || t.lineage.rootThreadId === tid) };
      }
      case "orchestration.getFullThreadDiff":
      case "orchestration.getTurnDiff":
        return { diff: "", files: [] };
      case "orchestration.searchThread":
      case "orchestration.searchThreads": {
        const q = String(payload.query ?? "").toLowerCase();
        const matches: Array<{ threadId: string; itemId: string; excerpt: string }> = [];
        for (const t of store.listThreads({ includeSettled: true })) {
          if (payload.threadId && t.id !== payload.threadId) continue;
          for (const it of store.getThreadItems(t.id)) {
            const txt = String(it.text ?? "");
            if (q && txt.toLowerCase().includes(q)) {
              matches.push({ threadId: t.id, itemId: it.id, excerpt: txt.slice(0, 180) });
            }
          }
        }
        return { matches: matches.slice(0, Number(payload.limit ?? 50)) };
      }

      case "scheduledTasks.upsert": {
        const ts = nowIso();
        const taskInput = (payload.task ?? payload) as Partial<EngineScheduledTask>;
        const id = String(taskInput.id ?? randomUUID());
        const existing = store.getScheduledTask(id);
        const next: EngineScheduledTask = {
          id,
          title: String(taskInput.title ?? existing?.title ?? "Routine"),
          prompt: String(taskInput.prompt ?? existing?.prompt ?? ""),
          enabled: taskInput.enabled ?? existing?.enabled ?? true,
          schedule: taskInput.schedule ?? existing?.schedule ?? { type: "interval", everyMs: 3_600_000 },
          projectId: taskInput.projectId ?? existing?.projectId ?? null,
          threadId: taskInput.threadId ?? existing?.threadId ?? null,
          threadMode: taskInput.threadMode ?? existing?.threadMode ?? "continue",
          modelSelection: taskInput.modelSelection ?? existing?.modelSelection ?? null,
          runtimeMode: taskInput.runtimeMode ?? existing?.runtimeMode ?? "auto",
          interactionMode: taskInput.interactionMode ?? existing?.interactionMode ?? "default",
          createdBy: taskInput.createdBy ?? existing?.createdBy ?? "user",
          creationSource: taskInput.creationSource ?? existing?.creationSource ?? "web",
          nextRunAt: existing?.nextRunAt ?? null,
          lastRunAt: existing?.lastRunAt ?? null,
          lastRunStatus: existing?.lastRunStatus ?? null,
          lastRunError: existing?.lastRunError ?? null,
          runCount: existing?.runCount ?? 0,
          createdAt: existing?.createdAt ?? ts,
          updatedAt: ts,
        };
        store.saveScheduledTask(next);
        emitTasks();
        return { task: next };
      }
      case "scheduledTasks.setEnabled": {
        const existing = store.getScheduledTask(String(payload.id ?? payload.taskId ?? ""));
        if (!existing) throw new Error("Routine not found");
        const next = { ...existing, enabled: Boolean(payload.enabled), updatedAt: nowIso() };
        store.saveScheduledTask(next);
        emitTasks();
        return { task: next };
      }
      case "scheduledTasks.delete": {
        store.deleteScheduledTask(String(payload.id ?? payload.taskId ?? ""));
        emitTasks();
        return { deleted: true };
      }
      case "scheduledTasks.runNow": {
        const task = store.getScheduledTask(String(payload.id ?? payload.taskId ?? ""));
        if (!task) throw new Error("Routine not found");
        void executeScheduledTask(task);
        return { started: true };
      }
      case "scheduledTasks.listWebhookDeliveries":
        return { deliveries: store.listWebhookDeliveries(String(payload.taskId ?? payload.id ?? "")) };
      case "scheduledTasks.rotateWebhookToken": {
        const task = store.getScheduledTask(String(payload.id ?? payload.taskId ?? ""));
        if (!task) throw new Error("Routine not found");
        const token = randomUUID().replace(/-/g, "");
        const next = { ...task, schedule: { ...task.schedule, type: "webhook" as const, token }, updatedAt: nowIso() };
        store.saveScheduledTask(next);
        emitTasks();
        return { task: next, token };
      }

      case "preview.list":
        return browser.list(typeof payload.threadId === "string" ? payload.threadId : undefined);
      case "preview.open":
        return await browser.open({
          threadId: String(payload.threadId ?? ""),
          profileId: typeof payload.profileId === "string" ? payload.profileId : null,
        });
      case "preview.close":
        return await browser.close({ threadId: String(payload.threadId ?? ""), tabId: String(payload.tabId ?? "") });

      case "peerLinks.list":
        return { links: [] };
      case "threadHandoff.options":
        return { options: [] };
      case "mcpGateway.servers":
        return { servers: [] };
      case "pullRequests.checks":
      case "pullRequests.detail":
        return null;

      default:
        throw new Error(`Unsupported Pixza Engine request: ${tag}`);
    }
  }

  async function executeScheduledTask(task: EngineScheduledTask) {
    const ts = nowIso();
    let targetThread = task.threadId ? store.getThread(task.threadId) : null;
    if (!targetThread || task.threadMode === "new_thread") {
      targetThread = makeThreadDefaults({
        projectId: task.projectId,
        title: task.title,
        modelSelection: task.modelSelection ?? null,
        createdBy: "system",
        creationSource: "server",
      });
      store.saveThread(targetThread);
      emitShell({ kind: "thread.updated", thread: targetThread });
    }
    store.saveScheduledTask({ ...task, lastRunAt: ts, lastRunStatus: "running", runCount: (task.runCount ?? 0) + 1, updatedAt: ts });
    emitTasks();
    try {
      await dispatchMessageTurn(targetThread, { text: task.prompt, createdBy: "system", modelSelection: task.modelSelection ?? targetThread.modelSelection });
      store.saveScheduledTask({ ...task, lastRunAt: ts, lastRunStatus: "completed", lastRunError: null, runCount: (task.runCount ?? 0) + 1, updatedAt: nowIso() });
    } catch (err) {
      store.saveScheduledTask({ ...task, lastRunAt: ts, lastRunStatus: "failed", lastRunError: String((err as Error).message ?? err), runCount: (task.runCount ?? 0) + 1, updatedAt: nowIso() });
    }
    emitTasks();
  }

  // Background scheduler tick for interval / once routines
  const schedulerTimer = setInterval(() => {
    const now = Date.now();
    for (const task of store.listScheduledTasks()) {
      if (!task.enabled) continue;
      if (task.schedule.type === "interval") {
        const last = task.lastRunAt ? Date.parse(task.lastRunAt) : 0;
        const every = Math.max(60_000, Number(task.schedule.everyMs) || 3_600_000);
        if (now - last >= every) void executeScheduledTask(task);
      } else if (task.schedule.type === "once" && !task.lastRunAt) {
        const runAt = Date.parse(task.schedule.runAt);
        if (Number.isFinite(runAt) && now >= runAt) void executeScheduledTask(task);
      }
    }
  }, 15_000);
  schedulerTimer.unref();

  const wssRpc = new WebSocketServer({ noServer: true });
  const wssPreview = new WebSocketServer({ noServer: true });

  wssRpc.on("connection", (ws: WebSocket) => {
    const cleanups = new Map<string, () => void>();
    const send = (msg: unknown) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };

    ws.on("message", (raw) => {
      let msg: any;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg._tag === "Ping") return send({ _tag: "Pong" });
      if (msg._tag === "Interrupt" && typeof msg.requestId === "string") {
        cleanups.get(msg.requestId)?.();
        cleanups.delete(msg.requestId);
        return;
      }
      if (msg._tag !== "Request") return;

      const id = String(msg.id);
      const tag = String(msg.tag);
      const payload = (msg.payload && typeof msg.payload === "object" ? msg.payload : {}) as Record<string, any>;

      if (tag === "orchestration.subscribeShell") {
        const listener = (ev: Record<string, unknown>) => send({ _tag: "Chunk", requestId: id, values: [ev] });
        shellSubs.add(listener);
        cleanups.set(id, () => shellSubs.delete(listener));
        send({
          _tag: "Chunk",
          requestId: id,
          values: [{ kind: "snapshot", snapshot: { projects: store.listProjects(false), threads: store.listThreads({ archived: false }) } }],
        });
        return;
      }

      if (tag === "orchestration.subscribeThread") {
        const tid = String(payload.threadId ?? "");
        const listener = (ev: Record<string, unknown>) => send({ _tag: "Chunk", requestId: id, values: [ev] });
        let set = threadSubs.get(tid);
        if (!set) {
          set = new Set();
          threadSubs.set(tid, set);
        }
        set.add(listener);
        cleanups.set(id, () => {
          set?.delete(listener);
          if (set?.size === 0) threadSubs.delete(tid);
        });
        const projection = store.getThreadProjection(tid);
        const seq = ++threadSeq;
        send({
          _tag: "Chunk",
          requestId: id,
          values: [
            { kind: "snapshot", projection, snapshotSequence: seq, hasMoreHistory: false },
            { kind: "synchronized", sequence: seq },
          ],
        });
        return;
      }

      if (tag === "scheduledTasks.subscribe") {
        const listener = (ev: Record<string, unknown>) => send({ _tag: "Chunk", requestId: id, values: [ev] });
        taskSubs.add(listener);
        cleanups.set(id, () => taskSubs.delete(listener));
        send({ _tag: "Chunk", requestId: id, values: [{ tasks: store.listScheduledTasks() }] });
        return;
      }

      if (tag === "subscribePreviewEvents") {
        const unsub = browser.subscribe((ev) => send({ _tag: "Chunk", requestId: id, values: [ev] }));
        cleanups.set(id, unsub);
        return;
      }

      void handleUnaryRpc(tag, payload)
        .then((value) => send({ _tag: "Exit", requestId: id, exit: { _tag: "Success", value } }))
        .catch((err) => send({ _tag: "Exit", requestId: id, exit: { _tag: "Failure", cause: { _tag: "Fail", error: { message: String((err as Error).message ?? err) } } } }));
    });

    ws.on("close", () => {
      for (const fn of cleanups.values()) {
        try { fn(); } catch {}
      }
      cleanups.clear();
    });
  });

  wssPreview.on("connection", (ws, req) => {
    const u = new URL(req.url ?? "/", `http://${host}`);
    browser.handleStreamWs(ws, u.searchParams);
  });

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", `http://${host}`);
    if (u.pathname === "/.well-known/t3/environment") return sendJson(res, 200, descriptorPayload());
    if (u.pathname === "/api/health") return sendJson(res, 200, { ok: true, engine: "pixza-native" });

    if (!isAuthorized(req, u)) return sendJson(res, 401, { error: "Unauthorized" });

    if (u.pathname === "/api/projects" && req.method === "GET") {
      return sendJson(res, 200, { projects: store.listProjects(false) });
    }
    if (u.pathname === "/api/auth/websocket-ticket/rpc" && req.method === "POST") {
      const ticket = randomUUID();
      tickets.set(ticket, Date.now() + 60_000);
      return sendJson(res, 200, { ticket });
    }
    if (u.pathname === "/api/voice/status") {
      return sendJson(res, 200, { supported: false, reason: "Use browser dictation or OpenAI/Gemini cloud transcription in Settings." });
    }
    if (u.pathname.startsWith("/api/workspaces/") && req.method === "GET") {
      await readJsonBody(req);
      return sendJson(res, 404, { error: "Not found" });
    }
    return sendJson(res, 404, { error: `Unknown native engine route: ${u.pathname}` });
  });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const u = new URL(req.url ?? "/", `http://${host}`);
    if (!isAuthorized(req, u)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    if (u.pathname === "/ws") {
      wssRpc.handleUpgrade(req, socket, head, (ws) => wssRpc.emit("connection", ws, req));
      return;
    }
    if (u.pathname === "/api/preview-stream/ws") {
      wssPreview.handleUpgrade(req, socket, head, (ws) => wssPreview.emit("connection", ws, req));
      return;
    }
    socket.destroy();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  const actualPort = (server.address() as AddressInfo).port;
  const actualUrl = `http://${host}:${actualPort}`;
  options.onLog?.(`[pixza-engine] native Pixza Engine listening at ${actualUrl} (0% t3 dependencies)`);

  return {
    url: actualUrl,
    port: actualPort,
    environmentId: store.environmentId,
    stop: async () => {
      clearInterval(schedulerTimer);
      for (const h of activeRuns.values()) h.abort();
      activeRuns.clear();
      browser.stop();
      wssRpc.close();
      wssPreview.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    },
  };
}
