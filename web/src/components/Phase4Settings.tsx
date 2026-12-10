import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { Download, KeyRound, Plus, QrCode as QrIcon, ShieldCheck, Trash2, Users } from "lucide-react";
import { Group, Row } from "./SettingsParts";
import { Pill, Switch } from "./ui";
import { toast, useApp } from "../store";
import {
  phase4Api,
  type AuditRow,
  type AuthUserSummary,
  type BotGuardrails,
  type ExtraChannelId,
  type ExtraChannelState,
  type PairingTokenSummary,
  type RelayStatus,
  type UserRole,
} from "../lib/phase4";

export function PairDeviceSection() {
  const [pairings, setPairings] = useState<PairingTokenSummary[]>([]);
  const [relay, setRelay] = useState<RelayStatus | null>(null);
  const [label, setLabel] = useState("Mobile Companion");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await phase4Api.pairingStatus();
      setPairings(Array.isArray(res?.pairings) ? res.pairings : []);
      setRelay(res?.relay ?? null);
    } catch {}
  };

  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    setBusy(true);
    try {
      const { pairing } = await phase4Api.createPairing(label.trim() || "Mobile Companion");
      setPairings((prev) => [pairing, ...prev]);
      toast(`Pairing code ${pairing.code} created (valid 15m)`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't create pairing code");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    try {
      await phase4Api.revokePairing(id);
      setPairings((prev) => prev.filter((item) => item.id !== id));
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't revoke pairing code");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Group title="Companion Device Pairing & NAT Relay">
      <div className="space-y-3 p-4 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Device label (e.g. Pixel 9)"
            aria-label="Companion device label"
            className="settings-input min-w-[160px] flex-1"
          />
          <Pill disabled={busy} onClick={() => void create()}>
            <QrIcon size={14} /> Pair Device
          </Pill>
        </div>
        {relay && (
          <div className="rounded-xl border border-line bg-card/70 px-3 py-2 text-[12px] text-muted">
            NAT Relay: {relay.configured ? (relay.connected ? `Connected (${relay.relayUrl})` : `Configured (${relay.relayUrl})`) : "Optional (set RELAY_URL for strict NAT traversal without Tailscale)"}
          </div>
        )}
        {pairings.length > 0 && (
          <div className="divide-y divide-line rounded-xl border border-line bg-card/60">
            {pairings.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-fg">{item.label}</div>
                  <div className="text-[11.5px] text-muted">
                    Code: <code className="rounded bg-elevated px-1.5 py-0.5 font-mono text-fg">{item.code}</code> ·{" "}
                    {item.claimed ? `Claimed by ${item.claimedDeviceName ?? "device"}` : "Waiting to claim"}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Revoke pairing ${item.label}`}
                  onClick={() => void revoke(item.id)}
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-hover hover:text-danger"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Group>
  );
}

export function ExtraChannelsSection() {
  const botsMap = useApp((s) => s.bots);
  const bots = useMemo(() => Object.values(botsMap).filter((b) => !b.hidden), [botsMap]);
  const [channels, setChannels] = useState<ExtraChannelState[]>([]);
  const [editing, setEditing] = useState<ExtraChannelId | null>(null);
  const [secret, setSecret] = useState("");
  const [botSlug, setBotSlug] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    phase4Api.extraChannels().then((res) => {
      if (Array.isArray(res?.channels)) setChannels(res.channels);
    }).catch(() => {});
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !secret.trim()) return;
    setBusy(true);
    try {
      const res = await phase4Api.configureExtraChannel(editing, {
        ...(editing === "telegram" ? { token: secret.trim() } : { webhookUrl: secret.trim() }),
        defaultBotSlug: botSlug || bots[0]?.slug || null,
        enabled: true,
      });
      setChannels(res.channels);
      setEditing(null);
      setSecret("");
      toast(`Saved ${editing} channel`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't save channel");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Group title="Additional Messaging Channels (Telegram · Slack · Discord)">
      <div className="divide-y divide-line">
        {channels.map((ch) => (
          <div key={ch.id} className="space-y-2 p-4 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium text-fg">{ch.label}</div>
                <div className="text-[12px] text-muted">
                  {ch.statusText}
                  {ch.defaultBotSlug ? ` · Default Bot: ${ch.defaultBotSlug}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {ch.configured && (
                  <Pill
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void phase4Api.disconnectExtraChannel(ch.id).then((r) => setChannels(r.channels))}
                  >
                    Disconnect
                  </Pill>
                )}
                <Pill variant="soft" onClick={() => { setEditing(editing === ch.id ? null : ch.id); setSecret(""); setBotSlug(ch.defaultBotSlug ?? bots[0]?.slug ?? ""); }}>
                  {editing === ch.id ? "Close" : ch.configured ? "Update" : "Connect"}
                </Pill>
              </div>
            </div>
            {editing === ch.id && (
              <form onSubmit={(e) => void save(e)} className="grid gap-2 pt-2 sm:grid-cols-2">
                <input
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={ch.id === "telegram" ? "Telegram Bot Token (from @BotFather)" : "Incoming Webhook URL (https://...)"}
                  className="settings-input w-full sm:col-span-2"
                />
                <select value={botSlug} onChange={(e) => setBotSlug(e.target.value)} className="settings-input w-full">
                  <option value="">No default Bot</option>
                  {bots.map((b) => (
                    <option key={b.slug} value={b.slug}>{b.name}</option>
                  ))}
                </select>
                <div className="flex justify-end">
                  <Pill type="submit" disabled={busy || !secret.trim()}>Save Channel</Pill>
                </div>
              </form>
            )}
          </div>
        ))}
      </div>
    </Group>
  );
}

export function BotGuardrailsCard({ botSlug }: { botSlug: string }) {
  const [guard, setGuard] = useState<BotGuardrails | null>(null);
  const [tokenCap, setTokenCap] = useState("");
  const [usdCap, setUsdCap] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    phase4Api.getGuardrails(botSlug).then((data) => {
      if (!live || !data || typeof data.botSlug !== "string") return;
      setGuard(data);
      setTokenCap(data.dailyTokenCap == null ? "" : String(data.dailyTokenCap));
      setUsdCap(data.monthlyUsdCap == null ? "" : String(data.monthlyUsdCap));
    }).catch(() => {});
    return () => { live = false; };
  }, [botSlug]);

  if (!guard) return null;

  const update = async (patch: Partial<BotGuardrails>) => {
    setBusy(true);
    try {
      const saved = await phase4Api.saveGuardrails(botSlug, patch);
      setGuard(saved);
      toast("Guardrails updated");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't save guardrails");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-line bg-card p-3.5 text-[12.5px]">
      <div className="flex items-center gap-2 font-medium text-fg">
        <ShieldCheck size={14} /> Guardrails & Spend Caps
      </div>
      <label className="flex items-center justify-between gap-2">
        <span className="text-muted">Exact origin Vault match</span>
        <Switch checked={guard.requireVaultOriginMatch} disabled={busy} label="Exact origin Vault match" onChange={(v) => void update({ requireVaultOriginMatch: v })} />
      </label>
      <label className="flex items-center justify-between gap-2">
        <span className="text-muted">Confirm Vault password fill</span>
        <Switch checked={guard.requireVaultConfirm} disabled={busy} label="Confirm Vault password fill" onChange={(v) => void update({ requireVaultConfirm: v })} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[11px] text-muted">Daily token cap</span>
          <input value={tokenCap} onChange={(e) => setTokenCap(e.target.value)} placeholder="Unlimited" className="settings-input w-full text-[12px]" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-muted">Monthly USD cap</span>
          <input value={usdCap} onChange={(e) => setUsdCap(e.target.value)} placeholder="Unlimited" className="settings-input w-full text-[12px]" />
        </label>
      </div>
      <div className="flex justify-end">
        <Pill
          variant="soft"
          disabled={busy}
          onClick={() => void update({
            dailyTokenCap: tokenCap.trim() ? Number(tokenCap) : null,
            monthlyUsdCap: usdCap.trim() ? Number(usdCap) : null,
          })}
        >
          Save caps
        </Pill>
      </div>
    </div>
  );
}

export function SecurityAuditPane() {
  const [mode, setMode] = useState<"single" | "multi">("single");
  const [users, setUsers] = useState<AuthUserSummary[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("member");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [u, a] = await Promise.all([phase4Api.listUsers(), phase4Api.listAudit(undefined, 50)]);
      if (u?.mode === "single" || u?.mode === "multi") setMode(u.mode);
      setUsers(Array.isArray(u?.users) ? u.users : []);
      setAudit(Array.isArray(a?.entries) ? a.entries : []);
    } catch {}
  };

  useEffect(() => {
    void load();
  }, []);

  const addUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    try {
      const res = await phase4Api.createUser({ email: email.trim(), password: password || undefined, role });
      setUsers((prev) => [...prev, res.user]);
      setEmail("");
      setPassword("");
      toast(`Added ${res.user.email} (${res.user.role})`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't add user");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Group title="Workspace Auth Mode & Team RBAC">
        <Row
          title={`Current auth mode: ${mode === "multi" ? "Multi-user RBAC (AUTH_MODE=multi)" : "Personal single-user (default)"}`}
          desc="Create team members with Owner, Admin, or Member roles, or connect SCIM 2.0 via SCIM_BEARER_TOKEN."
        >
          <span className={clsx("rounded-full px-2.5 py-0.5 text-[11.5px] font-medium", mode === "multi" ? "bg-success/15 text-success" : "bg-pill-soft text-muted")}>
            <Users size={12} className="mr-1 inline" />{users.length} user{users.length === 1 ? "" : "s"}
          </span>
        </Row>
        <form onSubmit={(e) => void addUser(e)} className="grid gap-2 border-t border-line p-4 sm:grid-cols-4">
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" className="settings-input sm:col-span-2" />
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (optional)" className="settings-input" />
          <div className="flex gap-1.5">
            <select value={role} onChange={(e) => setRole(e.target.value as UserRole)} className="settings-input min-w-0 flex-1">
              <option value="owner">Owner</option>
              <option value="admin">Admin</option>
              <option value="member">Member</option>
            </select>
            <Pill type="submit" disabled={busy || !email.trim()}><Plus size={13} /></Pill>
          </div>
        </form>
        {users.length > 0 && (
          <div className="divide-y divide-line border-t border-line">
            {users.map((u) => (
              <div key={u.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                <KeyRound size={14} className="text-muted" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{u.displayName} <span className="font-normal text-muted">({u.email})</span></div>
                  <div className="text-[11.5px] text-muted">{u.role} · {u.active ? "Active" : "Disabled"}</div>
                </div>
                <select
                  aria-label={`Role for ${u.email}`}
                  value={u.role}
                  onChange={(e) => void phase4Api.updateUser(u.id, { role: e.target.value as UserRole }).then((r) => setUsers((prev) => prev.map((x) => x.id === u.id ? r.user : x)))}
                  className="settings-input h-7 text-[11.5px]"
                >
                  <option value="owner">owner</option>
                  <option value="admin">admin</option>
                  <option value="member">member</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </Group>

      <Group title="Audit Log & Compliance Export">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 text-[13px]">
          <span className="text-muted">Download full gateway, channel, Vault, and guardrail events.</span>
          <div className="flex gap-2">
            <a href="/api/audit/export?format=json" className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-elevated px-3 text-[12px] font-medium text-fg hover:border-line-strong">
              <Download size={13} /> Export JSON
            </a>
            <a href="/api/audit/export?format=csv" className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-elevated px-3 text-[12px] font-medium text-fg hover:border-line-strong">
              <Download size={13} /> Export CSV
            </a>
          </div>
        </div>
        {audit.length > 0 && (
          <div className="max-h-60 overflow-y-auto border-t border-line font-mono text-[11.5px]">
            {audit.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center gap-2 border-b border-line/60 px-4 py-1.5 last:border-0">
                <span className="text-muted">{entry.at.slice(0, 19).replace("T", " ")}</span>
                <span className="font-medium text-fg">{entry.action}</span>
                {entry.botSlug && <span className="rounded bg-pill-soft px-1.5 text-[10.5px]">{entry.botSlug}</span>}
                {entry.target && <span className="truncate text-muted">{entry.target}</span>}
              </div>
            ))}
          </div>
        )}
      </Group>
    </div>
  );
}
