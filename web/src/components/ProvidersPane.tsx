import { useEffect, useState } from "react";
import clsx from "clsx";
import { Check, ChevronDown, ChevronUp, Plus, RefreshCw, Server, Sparkles, Terminal, Trash2 } from "lucide-react";
import { Group } from "./SettingsParts";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Pill, Switch } from "./ui";
import { loadProviders, toast, updateT3ProviderSettings, useApp } from "../store";
import type { Provider } from "../lib/types";

type DetectedCli = {
  id: string;
  label: string;
  driver: string;
  installed: boolean;
  path: string | null;
  npmPackage?: string;
  installHint?: string;
};

type ProviderDetectResponse = {
  clis: DetectedCli[];
  localServers: {
    ollama: { reachable: boolean; models: string[] };
    opencode: { reachable: boolean };
  };
};

type TextGeneratorKind = "openaiCompatible" | "anthropic";

type ApiPreset = {
  id: string;
  label: string;
  subtitle: string;
  kind: TextGeneratorKind;
  baseUrl: string;
  needsKey: boolean;
  keyPlaceholder?: string;
};

const API_PRESETS: ApiPreset[] = [
  { id: "openai", label: "OpenAI API", subtitle: "GPT-5, o3, o4-mini", kind: "openaiCompatible", baseUrl: "https://api.openai.com/v1", needsKey: true, keyPlaceholder: "sk-..." },
  { id: "anthropic", label: "Anthropic API", subtitle: "Claude Opus, Sonnet, Haiku", kind: "anthropic", baseUrl: "https://api.anthropic.com", needsKey: true, keyPlaceholder: "sk-ant-..." },
  { id: "openrouter", label: "OpenRouter", subtitle: "200+ models via single key", kind: "openaiCompatible", baseUrl: "https://openrouter.ai/api/v1", needsKey: true, keyPlaceholder: "sk-or-v1-..." },
  { id: "google", label: "Google Gemini API", subtitle: "Gemini 2.5 Pro & Flash", kind: "openaiCompatible", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", needsKey: true, keyPlaceholder: "AIza..." },
  { id: "xai", label: "xAI (Grok)", subtitle: "Grok 4 & Grok Code", kind: "openaiCompatible", baseUrl: "https://api.x.ai/v1", needsKey: true, keyPlaceholder: "xai-..." },
  { id: "groq", label: "Groq", subtitle: "Ultra-fast Llama & Qwen", kind: "openaiCompatible", baseUrl: "https://api.groq.com/openai/v1", needsKey: true, keyPlaceholder: "gsk_..." },
  { id: "deepseek", label: "DeepSeek", subtitle: "DeepSeek R1 & V3", kind: "openaiCompatible", baseUrl: "https://api.deepseek.com/v1", needsKey: true, keyPlaceholder: "sk-..." },
  { id: "mistral", label: "Mistral AI", subtitle: "Mistral Large & Codestral", kind: "openaiCompatible", baseUrl: "https://api.mistral.ai/v1", needsKey: true, keyPlaceholder: "..." },
  { id: "together", label: "Together AI", subtitle: "Open-weight hosted models", kind: "openaiCompatible", baseUrl: "https://api.together.xyz/v1", needsKey: true, keyPlaceholder: "..." },
  { id: "perplexity", label: "Perplexity Sonar", subtitle: "Web-grounded search models", kind: "openaiCompatible", baseUrl: "https://api.perplexity.ai", needsKey: true, keyPlaceholder: "pplx-..." },
  { id: "ollama", label: "Ollama (Local)", subtitle: "Local models on :11434", kind: "openaiCompatible", baseUrl: "http://127.0.0.1:11434/v1", needsKey: false },
  { id: "lmstudio", label: "LM Studio (Local)", subtitle: "Local OpenAI server on :1234", kind: "openaiCompatible", baseUrl: "http://127.0.0.1:1234/v1", needsKey: false },
];

const BUILTIN_DRIVERS = new Set(["codex", "claudeAgent", "cursor", "opencode", "antigravity", "fx", "kiro", "muse", "pi"]);

function slugifyId(prefix: string, raw: string, existing: Set<string>): string {
  const base = `${prefix}_${raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 36) || "custom"}`;
  if (!existing.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}_${i}`;
    if (!existing.has(candidate)) return candidate;
  }
}

export function ProvidersPane() {
  const allProviders = useApp((s) => s.allProviders);
  const readyProviders = useApp((s) => s.providers);
  const providerInstances = useApp((s) => s.providerInstances);
  const textGenerators = useApp((s) => s.textGenerators);

  const providers = allProviders.length > 0 ? allProviders : readyProviders;
  const [detected, setDetected] = useState<ProviderDetectResponse | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [installingDriver, setInstallingDriver] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAddAcp, setShowAddAcp] = useState(false);
  const [showAddApi, setShowAddApi] = useState(false);
  const [quickPresetId, setQuickPresetId] = useState<string | null>(null);
  const [quickPresetKey, setQuickPresetKey] = useState("");
  const [quickPresetUrl, setQuickPresetUrl] = useState("");

  const [acpName, setAcpName] = useState("Hermes Agent");
  const [acpSource, setAcpSource] = useState<"local" | "registry">("local");
  const [acpCommand, setAcpCommand] = useState("hermes");
  const [acpArgs, setAcpArgs] = useState("acp");
  const [acpAgentId, setAcpAgentId] = useState("");

  const [apiLabel, setApiLabel] = useState("OpenRouter");
  const [apiKind, setApiKind] = useState<TextGeneratorKind>("openaiCompatible");
  const [apiBaseUrl, setApiBaseUrl] = useState("https://openrouter.ai/api/v1");
  const [apiKey, setApiKey] = useState("");

  const scanHost = async () => {
    setDetecting(true);
    try {
      const res = await fetch("/api/providers/detect", { credentials: "same-origin" });
      if (res.ok) setDetected((await res.json()) as ProviderDetectResponse);
    } catch {}
    finally { setDetecting(false); }
  };

  useEffect(() => {
    void scanHost();
    void loadProviders();
  }, []);

  const installedCount = detected?.clis.filter((c) => c.installed).length ?? 0;
  const hermesDetected = detected?.clis.find((c) => c.id === "hermes" && c.installed);
  const hermesConfigured = providers.some(
    (p) => p.driver === "acpRegistry" && (p.displayName.toLowerCase().includes("hermes") || p.instanceId.includes("hermes")),
  );

  const saveInstance = async (instanceId: string, nextRecord: Record<string, unknown>, message: string) => {
    setBusyId(instanceId);
    try {
      const merged = { ...providerInstances, [instanceId]: nextRecord };
      await updateT3ProviderSettings({ providerInstances: merged });
      toast(message);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't save provider");
    } finally {
      setBusyId(null);
    }
  };

  const installCli = async (provider: Provider, npmPackage: string) => {
    setInstallingDriver(provider.driver);
    try {
      const res = await fetch("/api/providers/install", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ driver: provider.driver }),
      });
      const body = (await res.json()) as { ok?: boolean; error?: string; path?: string | null };
      if (!res.ok) throw new Error(body.error || "Install failed");
      await scanHost();
      const prev = providerInstances[provider.instanceId] ?? {};
      const prevConfig = prev.config && typeof prev.config === "object" ? (prev.config as Record<string, unknown>) : {};
      await updateT3ProviderSettings({
        providerInstances: {
          ...providerInstances,
          [provider.instanceId]: {
            ...prev,
            driver: provider.driver,
            displayName: (typeof prev.displayName === "string" && prev.displayName) || provider.displayName,
            enabled: true,
            config: {
              ...prevConfig,
              enabled: true,
              ...(body.path ? { binaryPath: body.path } : {}),
            },
          },
        },
      });
      toast(`Installed ${npmPackage} for ${provider.displayName}. If status stays cached, restart Pixza Engine.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : `Couldn't install ${npmPackage}`);
    } finally {
      setInstallingDriver(null);
    }
  };

  const toggleBuiltIn = async (provider: Provider, nextEnabled: boolean) => {
    const prev = providerInstances[provider.instanceId] ?? {};
    const prevConfig = prev.config && typeof prev.config === "object" ? (prev.config as Record<string, unknown>) : {};
    await saveInstance(
      provider.instanceId,
      {
        ...prev,
        driver: provider.driver,
        displayName: (typeof prev.displayName === "string" && prev.displayName) || provider.displayName,
        enabled: nextEnabled,
        config: {
          ...prevConfig,
          enabled: nextEnabled,
        },
      },
      `${provider.displayName} ${nextEnabled ? "enabled" : "disabled"}`,
    );
  };

  const enableHermesQuick = async () => {
    const id = "hermes_agent";
    const commandPath = hermesDetected?.path || "hermes";
    await saveInstance(
      id,
      {
        driver: "acpRegistry",
        displayName: "Hermes Agent",
        enabled: true,
        config: {
          source: "local",
          enabled: true,
          agentId: "",
          commandPath,
          commandArgs: ["acp"],
        },
      },
      "Hermes Agent added & enabled",
    );
  };

  const removeCustomInstance = async (instanceId: string, name: string) => {
    setBusyId(instanceId);
    try {
      const next = { ...providerInstances };
      delete next[instanceId];
      await updateT3ProviderSettings({ providerInstances: next });
      toast(`Removed ${name}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't remove provider");
    } finally {
      setBusyId(null);
    }
  };

  const submitCustomAcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acpName.trim()) return;
    if (acpSource === "local" && !acpCommand.trim()) return toast("Enter a command or executable path.");
    if (acpSource === "registry" && !acpAgentId.trim()) return toast("Enter an ACP Registry agent ID (for example: devin).");
    const existing = new Set(Object.keys(providerInstances));
    const id = slugifyId("acp", acpName, existing);
    await saveInstance(
      id,
      {
        driver: "acpRegistry",
        displayName: acpName.trim(),
        enabled: true,
        config:
          acpSource === "local"
            ? {
                source: "local",
                enabled: true,
                agentId: "",
                commandPath: acpCommand.trim(),
                commandArgs: acpArgs.trim() ? acpArgs.trim().split(/\s+/) : [],
              }
            : {
                source: "registry",
                enabled: true,
                agentId: acpAgentId.trim(),
                distribution: "auto",
              },
      },
      `Added ${acpName.trim()}`,
    );
    setShowAddAcp(false);
  };

  const submitApiEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = apiLabel.trim();
    const baseUrl = apiBaseUrl.trim();
    if (!label || !baseUrl) return toast("Enter a label and base URL.");
    try {
      const parsed = new URL(baseUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Invalid protocol");
    } catch {
      return toast("Enter a valid http:// or https:// base URL.");
    }
    const existing = new Set(Object.keys(textGenerators));
    const id = slugifyId(apiKind === "anthropic" ? "anthropic" : "openai", label, existing);
    setBusyId(id);
    try {
      await updateT3ProviderSettings({
        textGenerators: {
          ...textGenerators,
          [id]: {
            kind: apiKind,
            label,
            baseUrl,
            apiKey: apiKey.trim(),
            enabled: true,
          },
        },
      });
      setApiKey("");
      setShowAddApi(false);
      toast(`Saved ${label}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't save API endpoint");
    } finally {
      setBusyId(null);
    }
  };

  const toggleTextGenerator = async (id: string, entry: Record<string, unknown>, enabled: boolean) => {
    setBusyId(id);
    try {
      await updateT3ProviderSettings({
        textGenerators: { ...textGenerators, [id]: { ...entry, enabled } },
      });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't update endpoint");
    } finally {
      setBusyId(null);
    }
  };

  const removeTextGenerator = async (id: string) => {
    setBusyId(id);
    try {
      const next = { ...textGenerators };
      delete next[id];
      await updateT3ProviderSettings({ textGenerators: next });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't remove endpoint");
    } finally {
      setBusyId(null);
    }
  };

  const configuredGenerators = Object.entries(textGenerators);
  const totalCatalogCount = providers.length + (hermesConfigured ? 0 : 1) + API_PRESETS.length;
  const activeCount = readyProviders.length + configuredGenerators.filter(([, e]) => (e as { enabled?: boolean })?.enabled !== false).length;

  const saveQuickPreset = async (preset: ApiPreset) => {
    const id = preset.id;
    const baseUrl = (quickPresetUrl || preset.baseUrl).trim();
    if (!baseUrl) return toast("Enter a valid base URL.");
    if (preset.needsKey && !quickPresetKey.trim()) return toast(`Paste your ${preset.label} API key first.`);
    setBusyId(id);
    try {
      await updateT3ProviderSettings({
        textGenerators: {
          ...textGenerators,
          [id]: {
            kind: preset.kind,
            label: preset.label,
            baseUrl,
            apiKey: quickPresetKey.trim(),
            enabled: true,
          },
        },
      });
      setQuickPresetId(null);
      setQuickPresetKey("");
      setQuickPresetUrl("");
      toast(`Connected ${preset.label}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : `Couldn't connect ${preset.label}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mb-6 space-y-5">
      <section className="rounded-2xl border border-line bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
              <Sparkles size={15} className="text-attention" /> Providers & Harnesses ({activeCount} active / {totalCatalogCount} available)
            </h3>
            <p className="mt-0.5 text-[12px] text-muted">
              Enable agent runtimes (Claude, Codex, OpenCode, Hermes, Gemini / Antigravity, Grok Build, Pi, Kiro) and connect Cloud or Local API providers (OpenAI, Anthropic, OpenRouter, xAI, DeepSeek, Groq, Ollama).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Pill variant="soft" disabled={detecting} onClick={() => void scanHost()}>
              <RefreshCw size={12} className={detecting ? "animate-spin" : ""} /> Scan host
            </Pill>
            {!hermesConfigured && (
              <Pill disabled={busyId === "hermes_agent"} onClick={() => void enableHermesQuick()}>
                <Plus size={13} /> Add Hermes {hermesDetected ? "(Installed)" : "(ACP)"}
              </Pill>
            )}
          </div>
        </div>

        {detected && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-2.5 text-[11.5px]">
            <span className="text-muted">Detected ({installedCount} CLI):</span>
            {detected.clis.filter((c) => c.installed).map((cli) => (
              <span key={cli.id} title={cli.path ?? undefined} className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                <Check size={10} /> {cli.label}
              </span>
            ))}
            {detected.localServers.ollama.reachable && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                <Check size={10} /> Ollama ({detected.localServers.ollama.models.length} models)
              </span>
            )}
            {detected.localServers.opencode.reachable && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                <Check size={10} /> OpenCode Server (:4096)
              </span>
            )}
          </div>
        )}
      </section>

      <Group title={`Agent Runtimes & Harnesses (${providers.length + (hermesConfigured ? 0 : 1)})`}>
        {providers.length === 0 ? (
          <div className="px-4 py-4 text-[13px] text-muted">
            Waiting for Pixza Engine provider registry… Check Settings → Machines or reload once connected.
          </div>
        ) : (
          <div className="divide-y divide-line">
            {!hermesConfigured && (
              <div className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-line bg-elevated">
                    <Terminal size={15} className="text-fg" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13.5px] font-medium text-fg">Hermes Agent</span>
                      <span className="rounded-full bg-pill-soft px-2 py-0.5 text-[10.5px] font-medium text-muted">
                        {hermesDetected ? "Installed on host · Ready to add" : "ACP Harness"}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[12px] text-muted">
                      {hermesDetected?.path ? `Detected at ${hermesDetected.path}` : "Nous Research Hermes CLI over ACP"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Pill variant="soft" disabled={busyId === "hermes_agent"} onClick={() => void enableHermesQuick()}>
                      <Plus size={12} /> Enable Hermes
                    </Pill>
                  </div>
                </div>
              </div>
            )}
            {providers.map((provider) => {
              const ready = provider.enabled && provider.status === "ready";
              const expanded = expandedId === provider.instanceId;
              const isCustom = !BUILTIN_DRIVERS.has(provider.driver) || !BUILTIN_DRIVERS.has(provider.instanceId);
              const cliMatch = detected?.clis.find((c) => c.driver === provider.driver);
              return (
                <div key={provider.instanceId} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-line bg-elevated">
                      <ProviderInstanceIcon driver={provider.driver} displayName={provider.displayName} className="size-4" iconClassName="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13.5px] font-medium text-fg">{provider.displayName}</span>
                        <span className={clsx(
                          "rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                          ready
                            ? "bg-success/15 text-success"
                            : provider.enabled
                              ? "bg-attention/15 text-attention"
                              : "bg-pill-soft text-muted",
                        )}>
                          {ready ? `Ready · ${provider.models.length} models` : provider.enabled ? provider.status : "Disabled"}
                        </span>
                        {cliMatch?.installed && !ready && (
                          <span className="rounded-full border border-line bg-elevated px-2 py-0.5 text-[10.5px] text-muted">
                            CLI detected
                          </span>
                        )}
                      </div>
                      {provider.message && (
                        <p className="mt-0.5 truncate text-[12px] text-muted">{provider.message}</p>
                      )}
                      {!ready && cliMatch && !cliMatch.installed && (cliMatch.npmPackage || cliMatch.installHint) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px]">
                          {cliMatch.npmPackage ? (
                            <Pill
                              variant="soft"
                              disabled={installingDriver === provider.driver}
                              onClick={() => void installCli(provider, cliMatch.npmPackage!)}
                              className="h-7 px-2.5 text-[11.5px]"
                            >
                              {installingDriver === provider.driver ? "Installing…" : `Install ${cliMatch.npmPackage}`}
                            </Pill>
                          ) : (
                            <span className="text-muted">{cliMatch.installHint}</span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedId(expanded ? null : provider.instanceId)}
                        className="inline-flex h-7 items-center gap-1 rounded-full border border-line px-2.5 text-[11.5px] text-muted hover:border-line-strong hover:text-fg"
                      >
                        Configure {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>
                      {isCustom && (
                        <button
                          type="button"
                          disabled={busyId === provider.instanceId}
                          aria-label={`Remove ${provider.displayName}`}
                          onClick={() => void removeCustomInstance(provider.instanceId, provider.displayName)}
                          className="grid size-7 place-items-center rounded-full text-muted hover:bg-hover hover:text-danger"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                      <Switch
                        checked={provider.enabled}
                        label={`Enable ${provider.displayName}`}
                        onChange={(next) => void toggleBuiltIn(provider, next)}
                      />
                    </div>
                  </div>
                  {expanded && (
                    <ProviderConfigForm
                      provider={provider}
                      instance={providerInstances[provider.instanceId]}
                      busy={busyId === provider.instanceId}
                      onSave={(record) => saveInstance(provider.instanceId, record, `${provider.displayName} updated`)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Group>

      <Group title={`Cloud & Local API Providers (${API_PRESETS.length})`}>
        <div className="grid gap-2.5 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {API_PRESETS.map((preset) => {
            const matchEntry = Object.entries(textGenerators).find(
              ([id, val]) => id === preset.id || (val as { label?: string; baseUrl?: string })?.baseUrl === preset.baseUrl,
            );
            const existingId = matchEntry?.[0];
            const existing = matchEntry?.[1] as { enabled?: boolean; baseUrl?: string } | undefined;
            const connected = Boolean(matchEntry && existing?.enabled !== false);
            const openForm = quickPresetId === preset.id;
            return (
              <div key={preset.id} className={clsx("rounded-xl border p-3 transition-colors", connected ? "border-emerald-500/35 bg-emerald-500/5" : "border-line bg-app/50")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                      <span className="truncate">{preset.label}</span>
                      {connected && (
                        <span className="shrink-0 rounded-full bg-success/15 px-1.5 py-0.5 text-[10px] font-medium text-success">Active</span>
                      )}
                    </div>
                    <div className="truncate text-[11.5px] text-muted">{preset.subtitle}</div>
                  </div>
                  {existingId ? (
                    <Switch
                      checked={connected}
                      label={`Enable ${preset.label}`}
                      onChange={(enabled) => void toggleTextGenerator(existingId, existing ?? {}, enabled)}
                    />
                  ) : (
                    <Pill
                      variant="soft"
                      className="h-7 px-2.5 text-[11.5px]"
                      onClick={() => {
                        setQuickPresetId(openForm ? null : preset.id);
                        setQuickPresetUrl(preset.baseUrl);
                        setQuickPresetKey("");
                      }}
                    >
                      {openForm ? "Close" : "Connect"}
                    </Pill>
                  )}
                </div>
                {openForm && (
                  <div className="mt-2.5 space-y-2 border-t border-line/60 pt-2.5 text-[12px]">
                    {preset.needsKey && (
                      <input
                        type="password"
                        autoComplete="off"
                        value={quickPresetKey}
                        onChange={(e) => setQuickPresetKey(e.target.value)}
                        placeholder={preset.keyPlaceholder ?? "API key"}
                        aria-label={`${preset.label} API key`}
                        className="settings-input w-full font-mono text-[11.5px]"
                      />
                    )}
                    <input
                      value={quickPresetUrl}
                      onChange={(e) => setQuickPresetUrl(e.target.value)}
                      aria-label={`${preset.label} base URL`}
                      className="settings-input w-full font-mono text-[11px] text-muted"
                    />
                    <div className="flex justify-end gap-1.5">
                      <Pill variant="ghost" className="h-7 px-2.5 text-[11px]" onClick={() => setQuickPresetId(null)}>Cancel</Pill>
                      <Pill disabled={busyId === preset.id} className="h-7 px-2.5 text-[11px]" onClick={() => void saveQuickPreset(preset)}>
                        {busyId === preset.id ? "Saving…" : "Save"}
                      </Pill>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Group>

      <div className="flex flex-wrap gap-2">
        <Pill variant="soft" onClick={() => setShowAddAcp((v) => !v)}>
          <Terminal size={13} /> {showAddAcp ? "Hide custom agent" : "Add Hermes / custom ACP agent"}
        </Pill>
        <Pill variant="soft" onClick={() => setShowAddApi((v) => !v)}>
          <Server size={13} /> {showAddApi ? "Hide custom API form" : "Add custom OpenAI / Anthropic URL"}
        </Pill>
      </div>

      {showAddAcp && (
        <form onSubmit={(e) => void submitCustomAcp(e)} className="space-y-3 rounded-2xl border border-line bg-card p-4 text-[13px]">
          <div className="font-medium">Add ACP / CLI Agent Harness</div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => { setAcpName("Hermes Agent"); setAcpSource("local"); setAcpCommand(hermesDetected?.path || "hermes"); setAcpArgs("acp"); }}
              className="rounded-full border border-line bg-elevated px-2.5 py-1 text-[11.5px] hover:border-line-strong"
            >
              Hermes Agent (`hermes acp`)
            </button>
            <button
              type="button"
              onClick={() => { setAcpName("Devin ACP"); setAcpSource("registry"); setAcpAgentId("devin"); }}
              className="rounded-full border border-line bg-elevated px-2.5 py-1 text-[11.5px] hover:border-line-strong"
            >
              ACP Registry (`devin`)
            </button>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[12px] text-muted">Display name</span>
              <input value={acpName} onChange={(e) => setAcpName(e.target.value)} className="settings-input w-full" placeholder="Hermes Agent" />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-muted">Source</span>
              <select value={acpSource} onChange={(e) => setAcpSource(e.target.value as "local" | "registry")} className="settings-input w-full">
                <option value="local">Local CLI command</option>
                <option value="registry">Official ACP Registry</option>
              </select>
            </label>
            {acpSource === "local" ? (
              <>
                <label className="space-y-1">
                  <span className="text-[12px] text-muted">Executable path</span>
                  <input value={acpCommand} onChange={(e) => setAcpCommand(e.target.value)} className="settings-input w-full font-mono text-[12px]" placeholder="hermes" />
                </label>
                <label className="space-y-1">
                  <span className="text-[12px] text-muted">Arguments</span>
                  <input value={acpArgs} onChange={(e) => setAcpArgs(e.target.value)} className="settings-input w-full font-mono text-[12px]" placeholder="acp" />
                </label>
              </>
            ) : (
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[12px] text-muted">ACP Registry Agent ID</span>
                <input value={acpAgentId} onChange={(e) => setAcpAgentId(e.target.value)} className="settings-input w-full font-mono text-[12px]" placeholder="devin" />
              </label>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Pill type="button" variant="ghost" onClick={() => setShowAddAcp(false)}>Cancel</Pill>
            <Pill type="submit" disabled={busyId !== null}>Save Agent</Pill>
          </div>
        </form>
      )}

      {(showAddApi || Object.keys(textGenerators).length > 0) && (
        <Group title="API Endpoints (OpenRouter, Ollama, OpenAI, Anthropic)">
          {Object.entries(textGenerators).map(([id, raw]) => {
            const entry = raw as { label?: string; kind?: string; baseUrl?: string; enabled?: boolean };
            return (
              <div key={id} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-0">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{entry.label || id}</div>
                  <div className="truncate font-mono text-[11.5px] text-muted">{entry.kind} · {entry.baseUrl}</div>
                </div>
                <button
                  type="button"
                  disabled={busyId === id}
                  aria-label={`Remove ${entry.label || id}`}
                  onClick={() => void removeTextGenerator(id)}
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-hover hover:text-danger"
                >
                  <Trash2 size={13} />
                </button>
                <Switch
                  checked={entry.enabled !== false}
                  label={`Enable ${entry.label || id}`}
                  onChange={(enabled) => void toggleTextGenerator(id, raw, enabled)}
                />
              </div>
            );
          })}
          {showAddApi && (
            <form onSubmit={(e) => void submitApiEndpoint(e)} className="space-y-3 border-t border-line p-4 text-[13px]">
              <div className="flex flex-wrap gap-1.5">
                {API_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => { setApiLabel(preset.label); setApiKind(preset.kind); setApiBaseUrl(preset.baseUrl); }}
                    className="rounded-full border border-line bg-elevated px-2.5 py-1 text-[11.5px] hover:border-line-strong"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[12px] text-muted">Provider label</span>
                  <input value={apiLabel} onChange={(e) => setApiLabel(e.target.value)} className="settings-input w-full" placeholder="OpenRouter" />
                </label>
                <label className="space-y-1">
                  <span className="text-[12px] text-muted">Protocol</span>
                  <select value={apiKind} onChange={(e) => setApiKind(e.target.value as TextGeneratorKind)} className="settings-input w-full">
                    <option value="openaiCompatible">OpenAI-compatible</option>
                    <option value="anthropic">Anthropic</option>
                  </select>
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-[12px] text-muted">Base URL</span>
                  <input value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} className="settings-input w-full font-mono text-[12px]" placeholder="https://openrouter.ai/api/v1" />
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-[12px] text-muted">API key (optional for Ollama local)</span>
                  <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} className="settings-input w-full font-mono text-[12px]" placeholder="sk-..." />
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <Pill type="button" variant="ghost" onClick={() => setShowAddApi(false)}>Cancel</Pill>
                <Pill type="submit" disabled={busyId !== null}>Save API Provider</Pill>
              </div>
            </form>
          )}
        </Group>
      )}
    </div>
  );
}

function ProviderConfigForm({
  provider,
  instance,
  busy,
  onSave,
}: {
  provider: Provider;
  instance?: Record<string, unknown>;
  busy: boolean;
  onSave: (record: Record<string, unknown>) => Promise<void>;
}) {
  const cfg = (instance?.config && typeof instance.config === "object" ? instance.config : {}) as Record<string, unknown>;
  const [binaryPath, setBinaryPath] = useState(String(cfg.binaryPath ?? cfg.commandPath ?? ""));
  const [launchArgs, setLaunchArgs] = useState(
    Array.isArray(cfg.commandArgs) ? (cfg.commandArgs as string[]).join(" ") : String(cfg.launchArgs ?? ""),
  );
  const [authMethod, setAuthMethod] = useState(String(cfg.authMethod ?? "oauth-personal"));
  const [apiKey, setApiKey] = useState(String(cfg.apiKey ?? ""));
  const [gcpProject, setGcpProject] = useState(String(cfg.gcpProject ?? ""));
  const [gcpLocation, setGcpLocation] = useState(String(cfg.gcpLocation ?? ""));
  const [serverUrl, setServerUrl] = useState(String(cfg.serverUrl ?? ""));
  const [serverPassword, setServerPassword] = useState(String(cfg.serverPassword ?? ""));

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const nextConfig: Record<string, unknown> = { ...cfg, enabled: true };
    if (provider.driver === "antigravity") {
      nextConfig.authMethod = authMethod;
      if (apiKey.trim()) nextConfig.apiKey = apiKey.trim(); else delete nextConfig.apiKey;
      if (gcpProject.trim()) nextConfig.gcpProject = gcpProject.trim(); else delete nextConfig.gcpProject;
      if (gcpLocation.trim()) nextConfig.gcpLocation = gcpLocation.trim(); else delete nextConfig.gcpLocation;
      if (binaryPath.trim()) nextConfig.binaryPath = binaryPath.trim(); else delete nextConfig.binaryPath;
    } else if (provider.driver === "opencode") {
      if (binaryPath.trim()) nextConfig.binaryPath = binaryPath.trim(); else delete nextConfig.binaryPath;
      if (serverUrl.trim()) nextConfig.serverUrl = serverUrl.trim(); else delete nextConfig.serverUrl;
      if (serverPassword.trim()) nextConfig.serverPassword = serverPassword.trim(); else delete nextConfig.serverPassword;
    } else if (provider.driver === "acpRegistry") {
      if (binaryPath.trim()) nextConfig.commandPath = binaryPath.trim(); else delete nextConfig.commandPath;
      if (launchArgs.trim()) nextConfig.commandArgs = launchArgs.trim().split(/\s+/); else delete nextConfig.commandArgs;
    } else {
      if (binaryPath.trim()) nextConfig.binaryPath = binaryPath.trim(); else delete nextConfig.binaryPath;
      if (launchArgs.trim()) nextConfig.launchArgs = launchArgs.trim(); else delete nextConfig.launchArgs;
    }
    void onSave({
      ...instance,
      driver: provider.driver,
      displayName: (typeof instance?.displayName === "string" && instance.displayName) || provider.displayName,
      enabled: true,
      config: nextConfig,
    });
  };

  return (
    <form onSubmit={save} className="mt-3 space-y-2.5 rounded-xl border border-line/80 bg-app/60 p-3 text-[12.5px]">
      {provider.driver === "antigravity" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11.5px] text-muted">Sign-in method</span>
            <select value={authMethod} onChange={(e) => setAuthMethod(e.target.value)} className="settings-input w-full">
              <option value="oauth-personal">Google account</option>
              <option value="gemini-api-key">Gemini API key</option>
              <option value="oauth-business">Gemini Enterprise</option>
              <option value="agent-platform">Agent Platform (Vertex AI)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11.5px] text-muted">Gemini API key</span>
            <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} className="settings-input w-full" placeholder="AIza... (for API key mode)" />
          </label>
          {(authMethod === "oauth-business" || authMethod === "agent-platform") && (
            <>
              <label className="space-y-1">
                <span className="text-[11.5px] text-muted">GCP Project</span>
                <input value={gcpProject} onChange={(e) => setGcpProject(e.target.value)} className="settings-input w-full" placeholder="my-project-id" />
              </label>
              <label className="space-y-1">
                <span className="text-[11.5px] text-muted">GCP Location</span>
                <input value={gcpLocation} onChange={(e) => setGcpLocation(e.target.value)} className="settings-input w-full" placeholder="us-central1" />
              </label>
            </>
          )}
        </div>
      )}

      {provider.driver === "opencode" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11.5px] text-muted">Server URL (optional)</span>
            <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} className="settings-input w-full font-mono" placeholder="http://127.0.0.1:4096" />
          </label>
          <label className="space-y-1">
            <span className="text-[11.5px] text-muted">Server password (optional)</span>
            <input type="password" autoComplete="off" value={serverPassword} onChange={(e) => setServerPassword(e.target.value)} className="settings-input w-full" placeholder="Optional" />
          </label>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-[11.5px] text-muted">Binary path (optional)</span>
          <input value={binaryPath} onChange={(e) => setBinaryPath(e.target.value)} className="settings-input w-full font-mono" placeholder="Automatic" />
        </label>
        {(provider.driver === "codex" || provider.driver === "claudeAgent" || provider.driver === "pi" || provider.driver === "acpRegistry") && (
          <label className="space-y-1">
            <span className="text-[11.5px] text-muted">{provider.driver === "acpRegistry" ? "Arguments" : "Launch arguments"}</span>
            <input value={launchArgs} onChange={(e) => setLaunchArgs(e.target.value)} className="settings-input w-full font-mono" placeholder={provider.driver === "acpRegistry" ? "acp" : "Optional"} />
          </label>
        )}
      </div>

      <div className="flex justify-end">
        <Pill type="submit" disabled={busy}>Save & Enable</Pill>
      </div>
    </form>
  );
}
