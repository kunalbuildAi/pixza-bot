import {
  DEFAULT_FAILOVER_POLICY,
  modelTargetKey,
  normalizeFailoverPolicy,
  type FailoverErrorKind,
  type FailoverEvent,
  type FailoverPolicy,
  type ModelTarget,
} from "../shared/phase3.mts";
import type { AuditInput } from "./db.mts";
import type { EventStream } from "./routes/events.mts";

export function classifyFailoverError(text: string): FailoverErrorKind | null {
  const lower = text.toLowerCase();
  if (!lower.trim()) return null;
  if (/\b429\b|rate[_\s-]?limit|too many requests|requests per min|tokens per min|retry after/.test(lower)) {
    return "rate_limit";
  }
  if (/insufficient_quota|quota|billing|credit balance|exceeded your current|usage limit|out of usage|exhausted/.test(lower)) {
    return "quota";
  }
  if (/timed?\s*out|timeout|etimedout|econnreset|socket hang up|stream ended unexpectedly/.test(lower)) {
    return "timeout";
  }
  if (/\b50[234]\b|overloaded|service unavailable|bad gateway|gateway timeout|internal server error|upstream error/.test(lower)) {
    return "server_error";
  }
  return null;
}

const REASON_LABELS: Record<FailoverErrorKind, string> = {
  rate_limit: "rate limit",
  quota: "quota limit",
  timeout: "timeout",
  server_error: "upstream server error",
};

export function createModelFailover({
  getGlobalPolicy,
  getBotPolicy,
  switchThreadModel,
  dispatchContinuation,
  events,
  recordAudit,
  now = () => Date.now(),
}: {
  getGlobalPolicy: () => Promise<FailoverPolicy> | FailoverPolicy;
  getBotPolicy?: (botSlug: string) => Promise<FailoverPolicy | null> | FailoverPolicy | null;
  switchThreadModel: (threadId: string, target: ModelTarget) => Promise<void>;
  dispatchContinuation: (threadId: string, prompt: string) => Promise<void>;
  events?: EventStream;
  recordAudit?: (entry: AuditInput) => void;
  now?: () => number;
}) {
  const cooldowns = new Map<string, { target: ModelTarget; untilMs: number; reason: FailoverErrorKind }>();
  const turnSwitches = new Map<string, { count: number; updatedAt: number }>();
  const recentEvents: FailoverEvent[] = [];

  function pruneExpired(ts: number) {
    for (const [key, entry] of cooldowns.entries()) {
      if (entry.untilMs <= ts) cooldowns.delete(key);
    }
    for (const [key, entry] of turnSwitches.entries()) {
      if (ts - entry.updatedAt > 60 * 60_000) turnSwitches.delete(key);
    }
  }

  function clearCooldown(target?: ModelTarget) {
    if (!target) {
      cooldowns.clear();
      return;
    }
    cooldowns.delete(modelTargetKey(target));
  }

  async function effectivePolicy(botSlug?: string | null): Promise<FailoverPolicy> {
    if (botSlug && getBotPolicy) {
      const botPolicy = await getBotPolicy(botSlug);
      if (botPolicy && (botPolicy.enabled || botPolicy.chain.length > 0)) {
        return normalizeFailoverPolicy(botPolicy);
      }
    }
    return normalizeFailoverPolicy(await getGlobalPolicy());
  }

  async function observeTurnFailure({
    threadId,
    runId,
    botSlug = null,
    currentModel = null,
    errorText,
  }: {
    threadId: string;
    runId: string;
    botSlug?: string | null;
    currentModel?: ModelTarget | null;
    errorText: string;
  }): Promise<{ switched: boolean; to?: ModelTarget; reason?: FailoverErrorKind; detail?: string }> {
    const ts = now();
    pruneExpired(ts);

    const policy = await effectivePolicy(botSlug);
    if (!policy.enabled || policy.chain.length === 0) {
      return { switched: false, detail: "Failover disabled or empty chain" };
    }

    const reason = classifyFailoverError(errorText);
    if (!reason || !policy.retryOn.includes(reason)) {
      return { switched: false, detail: "Error does not match failover policy" };
    }

    const turnKey = `${threadId}:${runId}`;
    const used = turnSwitches.get(turnKey)?.count ?? 0;
    if (used >= policy.maxSwitchesPerTurn) {
      return { switched: false, reason, detail: `Reached maxSwitchesPerTurn (${policy.maxSwitchesPerTurn})` };
    }

    if (currentModel) {
      cooldowns.set(modelTargetKey(currentModel), {
        target: currentModel,
        untilMs: ts + policy.cooldownMs,
        reason,
      });
    }

    const currentKey = currentModel ? modelTargetKey(currentModel) : null;
    const candidate = policy.chain.find((target) => {
      const key = modelTargetKey(target);
      if (currentKey && key === currentKey) return false;
      const cooled = cooldowns.get(key);
      return !cooled || cooled.untilMs <= ts;
    });

    if (!candidate) {
      return { switched: false, reason, detail: "All configured fallback models are in cooldown" };
    }

    turnSwitches.set(turnKey, { count: used + 1, updatedAt: ts });

    await switchThreadModel(threadId, candidate);
    const fromLabel = currentModel ? `${currentModel.provider}/${currentModel.modelId}` : "previous model";
    const toLabel = `${candidate.provider}/${candidate.modelId}`;
    const handoffPrompt = `[Failover: Switched from ${fromLabel} to ${toLabel} due to ${REASON_LABELS[reason]}. Please continue handling the user's last request.]`;
    await dispatchContinuation(threadId, handoffPrompt);

    const event: FailoverEvent = {
      at: new Date(ts).toISOString(),
      threadId,
      botSlug,
      from: currentModel,
      to: candidate,
      reason,
      detail: `Switched from ${fromLabel} to ${toLabel} (${REASON_LABELS[reason]})`,
    };
    recentEvents.unshift(event);
    if (recentEvents.length > 50) recentEvents.length = 50;

    recordAudit?.({
      action: "model.failover",
      botSlug,
      threadId,
      runId,
      target: toLabel,
      status: "ok",
      details: { reason, from: currentModel, to: candidate },
    });
    events?.emit("failover", event);
    return { switched: true, to: candidate, reason, detail: event.detail };
  }

  async function status() {
    const ts = now();
    pruneExpired(ts);
    return {
      policy: normalizeFailoverPolicy(await Promise.resolve(getGlobalPolicy()).catch(() => DEFAULT_FAILOVER_POLICY)),
      cooldowns: [...cooldowns.values()].map((c) => ({
        target: c.target,
        reason: c.reason,
        until: new Date(c.untilMs).toISOString(),
      })),
      recent: [...recentEvents],
    };
  }

  return { observeTurnFailure, status, clearCooldown, effectivePolicy };
}

export type ModelFailover = ReturnType<typeof createModelFailover>;
