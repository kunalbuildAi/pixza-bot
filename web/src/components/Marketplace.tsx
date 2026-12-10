import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import {
  ArrowLeft,
  BookOpen,
  Bot as BotIcon,
  Brain,
  Bug,
  CalendarCheck,
  Check,
  Cloud,
  CreditCard,
  Database,
  FileCode2,
  FileText,
  GitPullRequest,
  Globe,
  Layers,
  MessageSquare,
  MonitorCheck,
  Package,
  Palette,
  Plug,
  Plus,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  Table,
  Trash2,
  WandSparkles,
} from "lucide-react";
import {
  MARKETPLACE_CATEGORIES,
  filterMarketplaceItems,
  marketplaceApi,
  pluginIconDomain,
  scopeLabel,
  type InstalledMarketplaceItem,
  type MarketplaceCatalogItem,
  type MarketplaceCategory,
  type MarketplaceKind,
} from "../lib/marketplace";
import { refreshBots, select, toast, useApp } from "../store";
import { AppIcon } from "./AppIcon";
import { Modal, Pill, Spinner, Switch } from "./ui";

const TABS: Array<{ id: "all" | MarketplaceKind; label: string }> = [
  { id: "all", label: "All" },
  { id: "agent", label: "Agents" },
  { id: "plugin", label: "Plugins & Apps" },
  { id: "skill", label: "Skills" },
];

const KIND_LABELS: Record<MarketplaceKind, string> = {
  agent: "Agent",
  plugin: "Plugin",
  skill: "Skill",
};

function EntryIcon({ name, size = 18 }: { name: string; size?: number }) {
  switch (name) {
    case "git-pull-request":
    case "github":
      return <GitPullRequest size={size} />;
    case "file-text":
      return <FileText size={size} />;
    case "search":
      return <Search size={size} />;
    case "globe":
      return <Globe size={size} />;
    case "rocket":
      return <Rocket size={size} />;
    case "book-open":
      return <BookOpen size={size} />;
    case "layers":
      return <Layers size={size} />;
    case "figma":
    case "palette":
      return <Palette size={size} />;
    case "message-square":
      return <MessageSquare size={size} />;
    case "database":
      return <Database size={size} />;
    case "credit-card":
      return <CreditCard size={size} />;
    case "cloud":
      return <Cloud size={size} />;
    case "bug":
      return <Bug size={size} />;
    case "brain":
      return <Brain size={size} />;
    case "shield-check":
      return <ShieldCheck size={size} />;
    case "monitor-check":
      return <MonitorCheck size={size} />;
    case "calendar-check":
      return <CalendarCheck size={size} />;
    case "table":
      return <Table size={size} />;
    case "file-code":
      return <FileCode2 size={size} />;
    default:
      return <Package size={size} />;
  }
}

const KIND_TINT: Record<MarketplaceKind, string> = {
  agent: "bg-sky-500/15 text-sky-300",
  plugin: "bg-emerald-500/15 text-emerald-300",
  skill: "bg-amber-500/15 text-amber-300",
};

function MarketplaceItemIcon({ item, size = 18 }: { item: MarketplaceCatalogItem; size?: number }) {
  const glyph = (
    <span className={clsx("grid size-full place-items-center", KIND_TINT[item.kind])}>
      <EntryIcon name={item.icon} size={size} />
    </span>
  );
  if (item.kind !== "plugin") {
    return <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-xl border border-line">{glyph}</span>;
  }
  return <AppIcon name={item.name} domain={pluginIconDomain(item)} fallback={glyph} />;
}

export function MarketplacePage({ onBack }: { onBack?: () => void }) {
  const bots = useApp((s) => s.bots);
  const botNames = useMemo(
    () => Object.fromEntries(Object.values(bots).map((bot) => [bot.slug, bot.name])),
    [bots],
  );
  const [items, setItems] = useState<MarketplaceCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<"all" | MarketplaceKind>("all");
  const [category, setCategory] = useState<"all" | MarketplaceCategory>("all");
  const [query, setQuery] = useState("");
  const [installedOnly, setInstalledOnly] = useState(false);
  const [active, setActive] = useState<MarketplaceCatalogItem | null>(null);
  const [customOpen, setCustomOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await marketplaceApi.list();
      setItems(data.items);
      setActive((prev) => (prev ? data.items.find((item) => item.id === prev.id) ?? null : null));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't load Marketplace.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(
    () => filterMarketplaceItems(items, { kind, category, q: query, installedOnly }),
    [items, kind, category, query, installedOnly],
  );

  const installedCount = useMemo(
    () => items.filter((item) => item.installs.length > 0).length,
    [items],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-chat">
      <header className="flex min-h-[54px] shrink-0 flex-wrap items-center gap-3 border-b border-line bg-chat/90 px-5 py-2.5 backdrop-blur-md">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="grid size-8 place-items-center rounded-full text-muted hover:bg-hover hover:text-fg"
          >
            <ArrowLeft size={18} />
          </button>
        )}
        <span className="workspace-brand-mark grid size-9 shrink-0 place-items-center rounded-xl text-fg">
          <Store size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[16px] font-semibold tracking-tight">Marketplace</h1>
          <p className="truncate text-[12px] text-muted">
            {items.length ? `${items.length} catalog items · ` : ""}Install Agent templates, MCP app plugins, and reusable skills ({installedCount} installed)
          </p>
        </div>
        <Pill variant="soft" onClick={() => setCustomOpen(true)}>
          <Plus size={14} /> Add custom
        </Pill>
      </header>

      <div className="shrink-0 space-y-3 border-b border-line px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Marketplace sections" className="flex flex-wrap gap-1 rounded-full bg-elevated p-1">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={kind === tab.id}
                onClick={() => setKind(tab.id)}
                className={clsx(
                  "rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors",
                  kind === tab.id ? "bg-pill text-pill-fg" : "text-muted hover:text-fg",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <label className="relative min-w-[200px] flex-1">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search agents, apps, or skills..."
              aria-label="Search Marketplace"
              className="h-9 w-full rounded-full border border-line bg-app/50 pr-3 pl-8 text-[13.5px] outline-none focus:border-line-strong"
            />
          </label>

          <button
            type="button"
            onClick={() => setInstalledOnly((v) => !v)}
            aria-pressed={installedOnly}
            className={clsx(
              "h-9 rounded-full border px-3.5 text-[12.5px] font-medium transition-colors",
              installedOnly ? "border-line-strong bg-active text-fg" : "border-line text-muted hover:text-fg",
            )}
          >
            Installed ({installedCount})
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {MARKETPLACE_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={clsx(
                "rounded-full border px-2.5 py-1 text-[12px] transition-colors",
                category === cat.id
                  ? "border-line-strong bg-active text-fg"
                  : "border-line/70 text-muted hover:border-line hover:text-fg",
              )}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-5">
        {loading ? (
          <div className="grid h-40 place-items-center text-muted">
            <div className="flex items-center gap-2 text-[13.5px]"><Spinner size={16} /> Loading catalog…</div>
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-line bg-elevated p-5 text-[13.5px]">
            <p className="text-danger">{error}</p>
            <Pill variant="soft" className="mt-3" onClick={() => void load()}>Retry</Pill>
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-line bg-elevated/60 p-8 text-center text-[13.5px] text-muted">
            No Marketplace items match your filter.
          </div>
        ) : (
          <div className="ob-panel-enter grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((item) => {
              const installed = item.installs.length > 0;
              return (
                <article
                  key={item.id}
                  className={clsx(
                    "workspace-card flex flex-col justify-between rounded-2xl border p-4",
                    installed ? "border-emerald-500/35 bg-elevated/85" : "border-line bg-card/90",
                  )}
                >
                  <div>
                    <div className="flex items-start gap-3">
                      <MarketplaceItemIcon item={item} size={18} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h2 className="truncate text-[14.5px] font-medium">{item.name}</h2>
                          {installed && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-active px-2 py-0.5 text-[11px] font-medium text-fg">
                              <Check size={11} /> Installed
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[12px] text-muted">
                          {KIND_LABELS[item.kind]} · {item.publisher} · v{item.version}
                        </p>
                      </div>
                    </div>

                    <p className="mt-3 line-clamp-2 text-[13px] leading-[19px] text-muted">{item.summary}</p>

                    <div className="mt-3 flex flex-wrap gap-1">
                      {item.tags.slice(0, 4).map((tag) => (
                        <span key={tag} className="rounded-full bg-app/70 px-2 py-0.5 text-[11px] text-muted">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/60 pt-3">
                    <span className="truncate text-[11.5px] text-muted">
                      {installed
                        ? item.installs.map((inst) => scopeLabel(inst.scope, botNames)).join(", ")
                        : item.kind === "plugin" && item.plugin
                          ? `${item.plugin.transport.toUpperCase()} MCP`
                          : item.kind === "agent"
                            ? "New Bot template"
                            : "Workspace SKILL.md"}
                    </span>
                    <Pill variant={installed ? "soft" : "primary"} onClick={() => setActive(item)}>
                      {installed ? "Manage" : "Install"}
                    </Pill>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {active && (
        <MarketplaceDetailModal
          item={active}
          bots={Object.values(bots).filter((b) => !b.hidden)}
          botNames={botNames}
          onClose={() => setActive(null)}
          onChanged={load}
        />
      )}

      {customOpen && (
        <CustomEntryModal
          onClose={() => setCustomOpen(false)}
          onSaved={async () => {
            setCustomOpen(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

function MarketplaceDetailModal({
  item,
  bots,
  botNames,
  onClose,
  onChanged,
}: {
  item: MarketplaceCatalogItem;
  bots: Array<{ slug: string; name: string }>;
  botNames: Record<string, string>;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [scope, setScope] = useState<string>("global");
  const [botName, setBotName] = useState(item.name);
  const [config, setConfig] = useState<Record<string, string>>({});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const defaults: Record<string, string> = {};
    for (const field of item.plugin?.fields ?? []) {
      if (!field.secret && field.defaultValue) defaults[field.key] = field.defaultValue;
    }
    setConfig(defaults);
    setSecrets({});
    setBotName(item.name);
    setScope("global");
    setError("");
  }, [item]);

  const installNow = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await marketplaceApi.install(item.id, {
        ...(item.kind === "agent" ? { botName } : { scope }),
        config,
        secrets,
      });
      await onChanged();
      if (res.createdBot) {
        await refreshBots();
        toast(`Created Bot "${res.createdBot.name}"`);
        select(res.createdBot.slug);
        onClose();
      } else {
        toast(`Installed ${item.name}`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Install failed.");
    } finally {
      setBusy(false);
    }
  };

  const toggleInstall = async (inst: InstalledMarketplaceItem) => {
    setBusy(true);
    setError("");
    try {
      await marketplaceApi.update(item.id, { scope: inst.scope, enabled: !inst.enabled });
      await onChanged();
      toast(`${item.name} ${inst.enabled ? "disabled" : "enabled"}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  };

  const uninstallScope = async (targetScope: string) => {
    setBusy(true);
    setError("");
    try {
      await marketplaceApi.uninstall(item.id, targetScope);
      await onChanged();
      toast(`Removed ${item.name} (${scopeLabel(targetScope, botNames)})`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Uninstall failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={item.name} onClose={() => { if (!busy) onClose(); }} className="w-[540px] max-w-full">
      <div className="min-h-0 space-y-4 overflow-y-auto p-4">
        <div className="flex items-start gap-3">
          <MarketplaceItemIcon item={item} size={20} />
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] text-muted">
              {KIND_LABELS[item.kind]} · {item.publisher} · v{item.version}
            </div>
            <p className="mt-1 text-[13.5px] leading-5">{item.summary}</p>
          </div>
        </div>

        {item.installs.length > 0 && (
          <div className="rounded-xl border border-line bg-app/50 p-3">
            <div className="mb-2 text-[12px] font-medium text-muted">Installed</div>
            <div className="space-y-2">
              {item.installs.map((inst) => (
                <div key={inst.scope} className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="min-w-0 truncate">{scopeLabel(inst.scope, botNames)}</span>
                  <div className="flex items-center gap-2">
                    {item.kind !== "agent" && (
                      <Switch
                        checked={inst.enabled}
                        disabled={busy}
                        label={`Toggle ${item.name}`}
                        onChange={() => void toggleInstall(inst)}
                      />
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void uninstallScope(inst.scope)}
                      aria-label={`Remove ${item.name} from ${inst.scope}`}
                      className="grid size-7 place-items-center rounded-full text-muted hover:bg-hover hover:text-danger"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {item.kind === "agent" && item.agentTemplate && (
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-[12.5px] text-muted">New Bot name</span>
              <input
                type="text"
                value={botName}
                disabled={busy}
                onChange={(event) => setBotName(event.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-transparent px-3 text-[14px] outline-none focus:border-line-strong"
              />
            </label>
            <div className="rounded-xl border border-line bg-app/40 p-3">
              <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-muted">
                <BotIcon size={13} /> Standing instructions
              </div>
              <p className="text-[12.5px] leading-5 whitespace-pre-wrap text-fg/90">{item.agentTemplate.instructions}</p>
            </div>
          </div>
        )}

        {item.kind !== "agent" && (
          <label className="block">
            <span className="mb-1 block text-[12.5px] text-muted">Install target</span>
            <select
              value={scope}
              disabled={busy}
              onChange={(event) => setScope(event.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-elevated px-3 text-[13.5px] outline-none focus:border-line-strong"
            >
              <option value="global">All Bots (Global)</option>
              {bots.map((bot) => (
                <option key={bot.slug} value={`bot:${bot.slug}`}>Bot: {bot.name}</option>
              ))}
            </select>
          </label>
        )}

        {item.kind === "plugin" && item.plugin && (
          <div className="space-y-3">
            <div className="rounded-xl border border-line bg-app/40 px-3 py-2 text-[12px] text-muted">
              <Plug size={12} className="mr-1.5 inline" />
              {item.plugin.transport === "http"
                ? `HTTP MCP: ${item.plugin.url}${item.plugin.oauth ? " (OAuth sign-in supported in MCP settings)" : ""}`
                : `Stdio MCP: ${item.plugin.command} ${(item.plugin.args ?? []).join(" ")}`}
            </div>
            {item.plugin.fields.map((field) => (
              <label key={field.key} className="block">
                <span className="mb-1 block text-[12.5px] text-muted">
                  {field.label} {field.required && <span className="text-danger">*</span>}
                </span>
                <input
                  type={field.secret ? "password" : "text"}
                  value={field.secret ? (secrets[field.key] ?? "") : (config[field.key] ?? "")}
                  disabled={busy}
                  placeholder={field.placeholder ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (field.secret) setSecrets((prev) => ({ ...prev, [field.key]: value }));
                    else setConfig((prev) => ({ ...prev, [field.key]: value }));
                  }}
                  className="h-9 w-full rounded-xl border border-line bg-transparent px-3 text-[13.5px] outline-none focus:border-line-strong"
                />
                {field.description && <span className="mt-1 block text-[11.5px] text-muted">{field.description}</span>}
              </label>
            ))}
          </div>
        )}

        {item.kind === "skill" && item.skill && (
          <div className="rounded-xl border border-line bg-app/40 p-3">
            <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-muted">
              <WandSparkles size={13} /> {item.skill.files[0]?.path ?? "SKILL.md"}
            </div>
            <pre className="max-h-48 overflow-auto font-mono text-[12px] leading-5 whitespace-pre-wrap text-fg/90">
              {item.skill.files[0]?.content ?? ""}
            </pre>
          </div>
        )}

        {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t border-line p-3">
        <Pill variant="soft" disabled={busy} onClick={onClose}>Close</Pill>
        <Pill disabled={busy} onClick={() => void installNow()}>
          {busy && <Spinner />} {item.kind === "agent" ? "Create Bot" : "Install"}
        </Pill>
      </div>
    </Modal>
  );
}

function CustomEntryModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const [kind, setKind] = useState<MarketplaceKind>("skill");
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [url, setUrl] = useState("");
  const [skillContent, setSkillContent] = useState("---\nname: my-skill\ndescription: Describe what this skill does\n---\n\n# Steps\n\n1. ");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const slug = id.trim() || name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      await marketplaceApi.addCustom({
        id: slug,
        kind,
        name: name.trim(),
        summary: summary.trim(),
        categories: ["other"],
        tags: ["custom"],
        icon: kind === "plugin" ? "globe" : "sparkles",
        ...(kind === "plugin"
          ? { plugin: { transport: "http", serverName: slug, url: url.trim(), fields: [] } }
          : { skill: { name: slug, files: [{ path: "SKILL.md", content: skillContent }] } }),
      });
      toast(`Added "${name.trim()}" to Marketplace`);
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't save custom item.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Add custom Marketplace item" onClose={() => { if (!busy) onClose(); }} className="w-[500px] max-w-full">
      <div className="min-h-0 space-y-3 overflow-y-auto p-4">
        <div className="flex gap-2">
          <Pill variant={kind === "skill" ? "primary" : "soft"} onClick={() => setKind("skill")}>
            <Sparkles size={13} /> Skill
          </Pill>
          <Pill variant={kind === "plugin" ? "primary" : "soft"} onClick={() => setKind("plugin")}>
            <Plug size={13} /> HTTP MCP Plugin
          </Pill>
        </div>

        <label className="block">
          <span className="mb-1 block text-[12.5px] text-muted">Name</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="My Custom Workflow" className="h-9 w-full rounded-xl border border-line bg-transparent px-3 text-[13.5px] outline-none focus:border-line-strong" />
        </label>

        <label className="block">
          <span className="mb-1 block text-[12.5px] text-muted">ID (slug)</span>
          <input type="text" value={id} onChange={(e) => setId(e.target.value)} placeholder="my-custom-workflow" className="h-9 w-full rounded-xl border border-line bg-transparent px-3 text-[13.5px] outline-none focus:border-line-strong" />
        </label>

        <label className="block">
          <span className="mb-1 block text-[12.5px] text-muted">Summary</span>
          <input type="text" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Short description" className="h-9 w-full rounded-xl border border-line bg-transparent px-3 text-[13.5px] outline-none focus:border-line-strong" />
        </label>

        {kind === "plugin" ? (
          <label className="block">
            <span className="mb-1 block text-[12.5px] text-muted">MCP HTTPS URL</span>
            <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" className="h-9 w-full rounded-xl border border-line bg-transparent px-3 text-[13.5px] outline-none focus:border-line-strong" />
          </label>
        ) : (
          <label className="block">
            <span className="mb-1 block text-[12.5px] text-muted">SKILL.md content</span>
            <textarea rows={7} value={skillContent} onChange={(e) => setSkillContent(e.target.value)} className="w-full rounded-xl border border-line bg-transparent p-3 font-mono text-[12.5px] outline-none focus:border-line-strong" />
          </label>
        )}

        {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line p-3">
        <Pill variant="soft" disabled={busy} onClick={onClose}>Cancel</Pill>
        <Pill disabled={busy || !name.trim()} onClick={() => void submit()}>{busy && <Spinner />} Save</Pill>
      </div>
    </Modal>
  );
}
