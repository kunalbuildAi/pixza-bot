import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, MessageCircle, Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { Group, Row, Select } from "./SettingsParts";
import { Pill, Spinner, Switch } from "./ui";
import { QrCode } from "./QrCode";
import {
  failoverApi,
  whatsappApi,
  type FailoverEvent,
  type FailoverPolicy,
  type ModelTarget,
  type WhatsAppStatus,
} from "../lib/phase3";
import { toast, useApp } from "../store";
import { ExtraChannelsSection } from "./Phase4Settings";

const TRIGGER_LABELS = [
  ["rate_limit", "Rate limit (429)"],
  ["quota", "Quota exhausted"],
  ["timeout", "Timeout"],
  ["server_error", "5xx / Overloaded"],
] as const;

export function FailoverChainSettings() {
  const providers = useApp((s) => s.providers);
  const [policy, setPolicy] = useState<FailoverPolicy | null>(null);
  const [cooldowns, setCooldowns] = useState<Array<{ target: ModelTarget; reason: string; until: string }>>([]);
  const [recent, setRecent] = useState<FailoverEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [newModelKey, setNewModelKey] = useState("");

  const modelChoices = providers.flatMap((p) =>
    (p.models ?? []).map((m) => ({
      key: `${p.instanceId}::${m.slug}`,
      provider: p.instanceId,
      modelId: m.slug,
      label: `${p.displayName || p.driver} · ${m.name || m.slug}`,
    })),
  );

  const load = async () => {
    try {
      const data = await failoverApi.status();
      setPolicy(data.policy);
      setCooldowns(data.cooldowns);
      setRecent(data.recent);
    } catch {
      /* gateway endpoint may not be mounted in isolated component tests */
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (!policy) return null;

  const save = async (next: FailoverPolicy) => {
    setBusy(true);
    setPolicy(next);
    try {
      const res = await failoverApi.save(next);
      setPolicy(res.policy);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't save failover policy");
    } finally {
      setBusy(false);
    }
  };

  const addTarget = () => {
    const picked = modelChoices.find((c) => c.key === newModelKey) ?? modelChoices[0];
    if (!picked) return;
    if (policy.chain.some((t) => t.provider === picked.provider && t.modelId === picked.modelId)) return;
    void save({ ...policy, chain: [...policy.chain, { provider: picked.provider, modelId: picked.modelId }] });
  };

  const moveTarget = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= policy.chain.length) return;
    const copy = [...policy.chain];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    void save({ ...policy, chain: copy });
  };

  const toggleTrigger = (key: "rate_limit" | "quota" | "timeout" | "server_error") => {
    const has = policy.retryOn.includes(key);
    const next = has ? policy.retryOn.filter((x) => x !== key) : [...policy.retryOn, key];
    void save({ ...policy, retryOn: next });
  };

  return (
    <Group title="Automatic mid-run failover">
      <Row
        title="Enable automatic model failover"
        desc="Switches an interrupted Bot run to the next backup model cleanly when hit by rate limits, quotas, or timeouts."
      >
        <Switch
          checked={policy.enabled}
          disabled={busy}
          label="Enable automatic model failover"
          onChange={(enabled) => void save({ ...policy, enabled })}
        />
      </Row>
      <div className="border-t border-line px-5 py-3.5 text-[13px]">
        <div className="mb-2 font-medium">Failover triggers</div>
        <div className="flex flex-wrap gap-2">
          {TRIGGER_LABELS.map(([id, label]) => {
            const active = policy.retryOn.includes(id);
            return (
              <button
                key={id}
                type="button"
                disabled={busy}
                aria-pressed={active}
                onClick={() => toggleTrigger(id)}
                className={`rounded-full border px-3 py-1 text-[12px] ${
                  active ? "border-line-strong bg-active text-fg" : "border-line text-muted hover:text-fg"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="border-t border-line px-5 py-3.5 text-[13px]">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-medium">Ordered fallback chain ({policy.chain.length})</span>
          {cooldowns.length > 0 && (
            <Pill
              variant="ghost"
              disabled={busy}
              onClick={() => void failoverApi.clearCooldowns().then(load)}
            >
              Clear {cooldowns.length} cooldown{cooldowns.length === 1 ? "" : "s"}
            </Pill>
          )}
        </div>
        {policy.chain.length === 0 ? (
          <p className="text-[12.5px] text-muted">No fallback models configured yet.</p>
        ) : (
          <div className="space-y-1.5">
            {policy.chain.map((target, idx) => (
              <div
                key={`${target.provider}:${target.modelId}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-line bg-app/50 px-3 py-2"
              >
                <span className="truncate font-mono text-[12px]">
                  {idx + 1}. {target.provider}/{target.modelId}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Move up"
                    disabled={busy || idx === 0}
                    onClick={() => moveTarget(idx, -1)}
                    className="rounded p-1 text-muted hover:bg-hover disabled:opacity-30"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label="Move down"
                    disabled={busy || idx === policy.chain.length - 1}
                    onClick={() => moveTarget(idx, 1)}
                    className="rounded p-1 text-muted hover:bg-hover disabled:opacity-30"
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label="Remove fallback"
                    disabled={busy}
                    onClick={() =>
                      void save({ ...policy, chain: policy.chain.filter((_, i) => i !== idx) })
                    }
                    className="rounded p-1 text-muted hover:bg-hover hover:text-danger"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {modelChoices.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              aria-label="Fallback model"
              value={newModelKey || modelChoices[0].key}
              onChange={(e) => setNewModelKey(e.target.value)}
              className="settings-input min-w-48 flex-1"
            >
              {modelChoices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
            <Pill variant="soft" disabled={busy} onClick={addTarget}>
              <Plus size={14} /> Add fallback
            </Pill>
          </div>
        )}
        {recent.length > 0 && (
          <div className="mt-3 border-t border-line/60 pt-2.5 text-[11.5px] text-muted">
            Latest switch: {recent[0].detail} ({new Date(recent[0].at).toLocaleTimeString()})
          </div>
        )}
      </div>
    </Group>
  );
}

export function ChannelsPane() {
  const botsMap = useApp((s) => s.bots);
  const bots = useMemo(() => Object.values(botsMap).filter((b) => !b.hidden), [botsMap]);
  const [wa, setWa] = useState<WhatsAppStatus | null>(null);
  const [phone, setPhone] = useState("");
  const [approvalBot, setApprovalBot] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = async () => {
    try {
      setWa(await whatsappApi.status());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load WhatsApp status");
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  if (!wa) {
    return error ? (
      <p role="alert" className="text-[13px] text-danger">{error}</p>
    ) : (
      <div role="status" className="grid h-28 place-items-center"><Spinner /></div>
    );
  }

  const runAction = async (fn: () => Promise<WhatsAppStatus | unknown>) => {
    setBusy(true);
    setError("");
    try {
      const next = await fn();
      if (next && typeof next === "object" && "linked" in next) setWa(next as WhatsAppStatus);
      else await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "WhatsApp action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-line bg-danger/10 p-3 text-[12.5px] text-danger">
          <ShieldAlert size={15} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <Group title="WhatsApp Bridge">
        <Row
          title={
            <span className="inline-flex items-center gap-2">
              <MessageCircle size={15} /> WhatsApp
            </span>
          }
          desc={
            wa.linked
              ? `Linked${wa.phoneNumber ? ` as +${wa.phoneNumber}` : ""}.`
              : wa.connecting
                ? "Waiting for phone scan or pairing code confirmation…"
                : wa.lastError || "Not linked yet. Connect via QR code or pairing code."
          }
        >
          <div className="flex items-center gap-2">
            <Pill variant="ghost" disabled={busy} onClick={() => void refresh()} aria-label="Refresh WhatsApp">
              <RefreshCw size={14} />
            </Pill>
            {wa.linked ? (
              <Pill variant="danger" disabled={busy} onClick={() => void runAction(() => whatsappApi.unlink())}>
                Unlink
              </Pill>
            ) : (
              <Pill disabled={busy} onClick={() => void runAction(() => whatsappApi.pair({ method: "qr" }))}>
                Pair with QR
              </Pill>
            )}
          </div>
        </Row>
        <Row title="Routing mode" desc="Personal answers only your own chat + allowlist; Dedicated issues 6-digit approval codes to unknown senders.">
          <Select
            label="WhatsApp mode"
            value={wa.mode}
            onChange={(mode) => void runAction(() => whatsappApi.configure({ mode: mode as "personal" | "dedicated" }))}
            options={[
              ["personal", "Personal (self + allowlist)"],
              ["dedicated", "Dedicated bot number"],
            ]}
          />
        </Row>
        <Row title="Default Bot" desc="Receives messages unless prefixed with @bot-slug.">
          <Select
            label="Default WhatsApp Bot"
            value={wa.defaultBotSlug ?? ""}
            onChange={(slug) => void runAction(() => whatsappApi.configure({ defaultBotSlug: slug || null }))}
            options={[["", "Select Bot…"], ...bots.map((b) => [b.slug, b.name] as const)]}
          />
        </Row>
        {!wa.linked && (
          <div className="border-t border-line px-5 py-3.5">
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!phone.trim()) return;
                void runAction(() => whatsappApi.pair({ method: "code", phoneNumber: phone.trim() }));
              }}
            >
              <input
                type="text"
                aria-label="WhatsApp phone number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="15551234567 (no +)"
                className="settings-input min-w-44 flex-1"
              />
              <Pill type="submit" variant="soft" disabled={busy || !phone.trim()}>
                Get pairing code
              </Pill>
            </form>
            {wa.qrCode && (
              <div className="mt-3 flex flex-col items-center gap-2 rounded-xl border border-line bg-app p-4">
                <QrCode url={wa.qrCode} className="size-40" />
                <span className="text-[12px] text-muted">Scan in WhatsApp → Linked Devices</span>
              </div>
            )}
            {wa.pairingCode && (
              <div className="mt-3 rounded-xl border border-line bg-app px-4 py-3 text-center">
                <div className="text-[12px] text-muted">Enter this code in WhatsApp → Linked Devices:</div>
                <div className="mt-1 font-mono text-[18px] font-semibold tracking-widest">{wa.pairingCode}</div>
              </div>
            )}
          </div>
        )}
      </Group>

      {wa.pending.length > 0 && (
        <Group title={`Pending Sender Approvals (${wa.pending.length})`}>
          {wa.pending.map((item) => (
            <div key={item.senderId} className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3 text-[13px] last:border-0">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{item.displayName} · Code <span className="font-mono">{item.code}</span></div>
                <div className="truncate text-[12px] text-muted">{item.lastMessage}</div>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label={`Assign Bot for ${item.senderId}`}
                  value={approvalBot[item.senderId] ?? wa.defaultBotSlug ?? bots[0]?.slug ?? ""}
                  onChange={(e) => setApprovalBot((prev) => ({ ...prev, [item.senderId]: e.target.value }))}
                  className="settings-input h-8 text-[12px]"
                >
                  {bots.map((b) => (
                    <option key={b.slug} value={b.slug}>{b.name}</option>
                  ))}
                </select>
                <Pill
                  variant="soft"
                  disabled={busy}
                  onClick={() =>
                    void runAction(() =>
                      whatsappApi.approve({
                        senderId: item.senderId,
                        code: item.code,
                        botSlug: approvalBot[item.senderId] ?? wa.defaultBotSlug ?? bots[0]?.slug ?? null,
                      }),
                    )
                  }
                >
                  Approve
                </Pill>
                <Pill variant="ghost" disabled={busy} onClick={() => void runAction(() => whatsappApi.deny(item.senderId))}>
                  Deny
                </Pill>
              </div>
            </div>
          ))}
        </Group>
      )}

      {wa.allowlist.length > 0 && (
        <Group title={`Approved Senders (${wa.allowlist.length})`}>
          {wa.allowlist.map((entry) => (
            <div key={entry.senderId} className="flex items-center justify-between gap-2 border-b border-line px-5 py-3 text-[13px] last:border-0">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[12.5px]">{entry.senderId}</div>
                <div className="text-[11.5px] text-muted">Routes to: {entry.botSlug ?? "default Bot"}</div>
              </div>
              <Pill variant="ghost" disabled={busy} onClick={() => void runAction(() => whatsappApi.deny(entry.senderId))}>
                Remove
              </Pill>
            </div>
          ))}
        </Group>
      )}
      <ExtraChannelsSection />
    </div>
  );
}
