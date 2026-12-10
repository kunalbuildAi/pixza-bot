import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Compass, Copy, Globe, Hand, KeyRound, Lock, Maximize2, Monitor, PanelRight, Plus, RotateCw, ShieldAlert, Trash2, X } from "lucide-react";
import { Avatar } from "./Avatar";
import { ActivityAvatar } from "./ActivityAvatar";
import { IconButton, Spinner } from "./ui";
import { botStatus, openDialog, toast, useApp } from "../store";
import { closeBrowser, openBrowser, profileLabel } from "../lib/previewApi";
import { browserExtApi, type BrowserExtStatus, type BrowserSiteDecision } from "../lib/browserExt";
import { threadTarget } from "../lib/t3";
import type { Bot } from "../lib/types";

import { ComputerScreen, useBrowser, useDesktop, type BrowserInspectorSnapshot, type ComputerControl } from "./Computer";

type VaultLoginCandidate = { id: string; title?: string; website?: string; websites?: string[]; username?: string; domain?: string; hasPassword?: boolean };

const BOOKMARKS = [
  { label: "Google", url: "https://www.google.com" },
  { label: "GitHub", url: "https://github.com" },
  { label: "Gmail", url: "https://mail.google.com" },
  { label: "Canva", url: "https://www.canva.com" },
  { label: "Notion", url: "https://www.notion.so" },
  { label: "Linear", url: "https://linear.app" },
  { label: "Figma", url: "https://www.figma.com" },
  { label: "DuckDuckGo", url: "https://duckduckgo.com" },
];

function urlMatchesLogin(rawUrl: string | undefined, item: VaultLoginCandidate): boolean {
  if (!rawUrl || !rawUrl.startsWith("http")) return false;
  let host = "";
  try { host = new URL(rawUrl).hostname.toLowerCase(); } catch { return false; }
  const sites = [...(item.websites ?? []), item.website, item.domain].filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  return sites.some((site) => {
    const clean = site.trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/:?#]/)[0];
    return clean && (host === clean || host.endsWith(`.${clean}`));
  });
}

/** The full-page computer view, backed by Pixza Engine's browser. */
export function ComputerOverlay({ slug }: { slug: string }) {
  const bot = useApp(s => s.bots[slug]);
  const selected = useApp(s => s.selected === slug ? s.selectedThreadId : null);
  const threadId = selected ?? bot?.mainThreadId;
  const desktop = useDesktop();
  if (bot && desktop) return <DesktopView bot={bot} url={desktop.url} />;
  if (!bot || !threadId) return null;
  // A changed conversation remounts all local ownership and panel state.
  return <BrowserWorkspacePanel key={`${slug}:${threadId}`} bot={bot} threadId={threadId} mode="overlay" onClose={() => openDialog(null)} />;
}

export function BrowserWorkspacePanel({ bot, threadId, mode = "overlay", onClose, onExpand }: { bot: Bot; threadId: string; mode?: "overlay" | "dock"; onClose: () => void; onExpand?: () => void }) {
  const isOverlay = mode === "overlay";
  const root = useRef<HTMLDivElement>(null);
  const { state, refresh } = useBrowser(threadId);
  const [browserMode, setBrowserMode] = useState<"builtin" | "chrome">("builtin");
  const [tabId, setTabId] = useState<string | null>(null);
  const [controlTarget, setControlTarget] = useState<string | null>(null);
  const [ownership, setOwnership] = useState<ComputerControl | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingNavUrl, setPendingNavUrl] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<"back" | "forward" | "reload" | null>(null);
  const [quickUrl, setQuickUrl] = useState("");
  const [watchUrl, setWatchUrl] = useState("");
  const [quickUrlError, setQuickUrlError] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<"activity" | "console" | "network">("activity");
  const [inspectorData, setInspectorData] = useState<BrowserInspectorSnapshot>({ console: [], network: [] });
  const [logs, setLogs] = useState<string[]>([]);
  const [vaultLogins, setVaultLogins] = useState<VaultLoginCandidate[]>([]);
  const [vaultFillBusy, setVaultFillBusy] = useState(false);
  const [chromeStatus, setChromeStatus] = useState<BrowserExtStatus | null>(null);
  const [chromeBusy, setChromeBusy] = useState(false);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const appendLog = (entry: string) => setLogs((prev) => [`${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · ${entry}`, ...prev].slice(0, 40));
  const status = useApp(s => botStatus(bot, s));
  const index = state.kind === "loading" ? null : state.index;
  const tabs = index?.tabs.filter(tab => tab.runtime === "server") ?? [];
  const tab = tabs.find(tab => tab.tabId === tabId) ?? tabs.at(-1);
  const streamKey = tab ? JSON.stringify([threadId, index?.serverEpoch, tab.tabId, tab.profileId]) : null;
  const control = streamKey !== null && controlTarget === streamKey && state.kind === "ready";
  const controlling = control && ownership?.canOperate && ownership.controller === "you";
  const close = onClose;
  const returnControl = () => { setControlTarget(null); setOwnership(null); setPendingNavUrl(null); setPendingAction(null); };
  const matchingLogins = useMemo(() => vaultLogins.filter((item) => urlMatchesLogin(tab?.url, item)), [vaultLogins, tab?.url]);

  useEffect(() => {
    setWatchUrl(tab?.url && tab.url !== "about:blank" ? tab.url : "");
  }, [tab?.url]);

  useEffect(() => {
    let alive = true;
    fetch("/api/vault", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { items?: VaultLoginCandidate[] } | null) => {
        if (alive && Array.isArray(data?.items)) {
          setVaultLogins(data.items.filter((x: any) => x?.type === "login"));
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const refreshChromeStatus = async () => {
    try {
      const next = await browserExtApi.status();
      setChromeStatus(next);
    } catch {
      // ignore if extension route unavailable
    }
  };

  useEffect(() => {
    void refreshChromeStatus();
    if (browserMode !== "chrome") return;
    const timer = window.setInterval(() => { void refreshChromeStatus(); }, 3000);
    return () => window.clearInterval(timer);
  }, [browserMode]);

  const fillVaultField = async (login: VaultLoginCandidate, field: "username" | "password") => {
    if (!tab || vaultFillBusy) return;
    setVaultFillBusy(true);
    try {
      const res = await fetch("/api/preview-vault-fill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId, tabId: tab.tabId, loginId: login.id, field }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      appendLog(`Vault filled ${field} for ${login.title || login.domain || "login"}`);
      toast(`Filled ${field} from Vault`);
    } catch (err) {
      toast(err instanceof Error ? err.message : `Couldn't fill ${field}`);
    } finally {
      setVaultFillBusy(false);
    }
  };

  const launchUrl = (raw: string) => {
    try {
      const trimmed = raw.trim();
      if (!trimmed) return;
      const next = new URL(trimmed.includes("://") ? trimmed : trimmed.includes(".") && !trimmed.includes(" ") ? `https://${trimmed}` : `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`);
      if (!["http:", "https:"].includes(next.protocol) || next.href.length > 2048 || next.username || next.password) {
        setQuickUrlError("Enter a valid http or https address.");
        return;
      }
      setQuickUrlError(null);
      setPendingNavUrl(next.href);
      setOwnership(null);
      setControlTarget(streamKey);
    } catch {
      setQuickUrlError("Enter a valid http or https address.");
    }
  };
  const triggerNavAction = (action: "back" | "forward" | "reload") => {
    if (!streamKey) return;
    setPendingAction(action);
    setOwnership(null);
    setControlTarget(streamKey);
  };
  useEffect(() => { setControlTarget(null); setOwnership(null); }, [streamKey, state.kind]);
  useEffect(() => {
    if (!isOverlay) return;
    const previous = document.activeElement;
    const target = root.current;
    const buttons = () => Array.from(target?.querySelectorAll<HTMLElement>('button, input, textarea, select, [tabindex="0"]') ?? []).filter(element => !element.matches(':disabled, [hidden]'));
    if (!target?.contains(document.activeElement)) buttons()[0]?.focus({ preventScroll: true });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      // While controlling the page, Tab on the streamed image belongs to it.
      if (control && document.activeElement?.tagName === "IMG") return;
      const list = buttons(), first = list[0], last = list.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !target?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !target?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", trap);
    return () => { window.removeEventListener("keydown", trap); if (previous instanceof HTMLElement && previous.isConnected && !target?.contains(previous)) previous.focus({ preventScroll: true }); };
  }, [control, isOverlay]);
  useEffect(() => {
    if (!isOverlay) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || control) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [control, isOverlay, close]);
  const open = async () => {
    if (pending) return;
    setPending(true); setError(null); returnControl();
    try {
      const opened = await openBrowser(threadId, tab?.profileId ?? undefined);
      setTabId(opened.tabId);
      appendLog(`Opened tab ${opened.tabId}`);
      await refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "Couldn’t open the browser"); }
    finally { setPending(false); }
  };
  const closeTab = async (targetTabId = tab?.tabId) => {
    if (!targetTabId || pending) return;
    setPending(true); setError(null); returnControl();
    try { await closeBrowser(threadId, targetTabId); appendLog(`Closed tab ${targetTabId}`); await refresh(); }
    catch (error) { setError(error instanceof Error ? error.message : "Couldn’t close the tab"); }
    finally { setPending(false); }
  };
  const statusText = controlling ? "You're in control" : control ? ownership?.canOperate === false ? "Read-only" : ownership?.controller === "another-viewer" ? "Another viewer has control" : "Requesting control…" : "Watching";
  return <div ref={root} role={isOverlay ? "dialog" : "region"} aria-modal={isOverlay ? "true" : undefined} aria-label={`${bot.name}’s computer`} className={isOverlay ? "fixed inset-0 z-50 flex flex-col bg-app text-fg" : "browser-dock-pane flex h-full min-h-0 flex-col border-l border-line bg-app text-fg"} style={isOverlay ? { paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" } : undefined}>
    <header className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-2 border-b border-line bg-sidebar/95 px-3 py-2 backdrop-blur-md">
      {isOverlay ? (
        <button type="button" aria-label="Back to conversation" onClick={close} className="grid size-8 shrink-0 place-items-center rounded-full border border-line bg-elevated/80 text-fg hover:border-line-strong hover:bg-hover"><ArrowLeft size={18} /></button>
      ) : (
        <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-elevated/80 text-muted"><Globe size={14} /></span>
      )}
      <div className="flex shrink-0 items-center gap-2 pr-1">
        {controlling ? <Avatar shape={bot.shape} color={bot.color} picture={bot.avatarImage} petdex={bot.avatarPetdex} size={22} state="waiting" /> : <ActivityAvatar threadId={bot.mainThreadId} status={status} shape={bot.shape} color={bot.color} picture={bot.avatarImage} petdex={bot.avatarPetdex} size={22} />}
        <span className="max-w-[130px] truncate text-[13.5px] font-semibold">{isOverlay ? bot.name : "Browser"}</span>
      </div>
      <div role="tablist" aria-label="Browser source" className="flex shrink-0 items-center rounded-full border border-line bg-app/70 p-0.5 text-[11.5px]">
        <button type="button" role="tab" aria-selected={browserMode === "builtin"} onClick={() => setBrowserMode("builtin")} className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 font-medium transition-colors ${browserMode === "builtin" ? "bg-elevated text-fg shadow-xs" : "text-muted hover:text-fg"}`}>
          <Globe size={11} /> Built-in
        </button>
        <button type="button" role="tab" aria-selected={browserMode === "chrome"} onClick={() => setBrowserMode("chrome")} className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 font-medium transition-colors ${browserMode === "chrome" ? "bg-elevated text-fg shadow-xs" : "text-muted hover:text-fg"}`}>
          <Compass size={11} /> Chrome
          {chromeStatus?.connected && <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />}
        </button>
      </div>
      {browserMode === "builtin" && tab && <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-[12px]">
        {tabs.map((item) => {
          const active = item.tabId === tab.tabId;
          return (
            <div key={item.tabId} className={`flex max-w-[200px] shrink-0 items-center gap-1.5 rounded-lg border py-1 pr-1 pl-2.5 transition-colors ${active ? "border-line-strong bg-elevated text-fg" : "border-transparent bg-card/60 text-muted hover:border-line hover:text-fg"}`}>
              <Globe size={12} className="shrink-0 opacity-75" />
              <button type="button" data-tab-id={item.tabId} aria-pressed={active} onClick={() => { returnControl(); setTabId(item.tabId); }} className="min-w-0 truncate text-left font-medium" title={`${item.title || item.url || "New tab"} (${profileLabel(item.profileId)})`}>
                {item.title || item.url || "New tab"}
              </button>
              <button type="button" aria-label={`Close ${item.title || "tab"}`} disabled={pending || state.kind !== "ready"} onClick={() => void closeTab(item.tabId)} className="grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-fg"><X size={12} /></button>
            </div>
          );
        })}
        <IconButton aria-label="Open browser tab" disabled={pending || state.kind !== "ready"} onClick={() => void open()} className="size-7 shrink-0 text-muted hover:text-fg"><Plus size={15} /></IconButton>
      </div>}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {browserMode === "builtin" && matchingLogins.length > 0 && (
          <div className="flex items-center gap-1">
            {matchingLogins[0].username && (
              <button type="button" disabled={vaultFillBusy} onClick={() => void fillVaultField(matchingLogins[0], "username")} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-line bg-elevated/80 px-2.5 text-[11.5px] font-medium text-fg hover:border-line-strong hover:bg-hover disabled:opacity-40" title={`Fill username (${matchingLogins[0].username})`}>
                <KeyRound size={12} /> Fill User
              </button>
            )}
            {matchingLogins[0].hasPassword && (
              <button type="button" disabled={vaultFillBusy} onClick={() => void fillVaultField(matchingLogins[0], "password")} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 text-[11.5px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40" title="Fill saved password into focused field">
                <Lock size={12} /> Fill Pass
              </button>
            )}
          </div>
        )}
        {browserMode === "builtin" && (tab ? control ? <button type="button" onClick={returnControl} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3.5 text-[12.5px] font-medium text-emerald-300 hover:bg-emerald-500/25"><Check size={14} />{controlling ? "I'm done" : "Cancel"}</button> : <button type="button" onClick={() => { setOwnership(null); setControlTarget(streamKey); }} disabled={state.kind !== "ready" || pending} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-pill px-3.5 text-[12.5px] font-medium text-pill-fg hover:brightness-110 disabled:opacity-40"><Hand size={14} />Take control</button> : null)}
        {browserMode === "builtin" && <button type="button" aria-label="Toggle browser inspector" aria-pressed={inspectorOpen} onClick={() => setInspectorOpen((v) => !v)} className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors ${inspectorOpen ? "border-line-strong bg-active text-fg" : "border-line bg-elevated/70 text-muted hover:border-line-strong hover:text-fg"}`}><PanelRight size={14} /> {!isOverlay ? "" : "Inspector"}</button>}
        {!isOverlay && onExpand && <IconButton title="Expand full screen" aria-label="Expand full screen" onClick={onExpand} className="size-8 border border-line bg-elevated/70"><Maximize2 size={14} /></IconButton>}
        {!isOverlay && <IconButton title="Close browser pane" aria-label="Close browser pane" onClick={close} className="size-8 border border-line bg-elevated/70"><X size={14} /></IconButton>}
      </div>
    </header>
    {browserMode === "builtin" && tab && !control && <form onSubmit={(e) => { e.preventDefault(); launchUrl(watchUrl || "https://www.google.com"); }} className="flex shrink-0 items-center gap-1.5 border-b border-line bg-sidebar/75 px-3 py-1.5 text-[12px]">
      <button type="button" aria-label="Navigate back" title="Back" disabled={state.kind !== "ready"} onClick={() => triggerNavAction("back")} className="grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-elevated/70 text-muted hover:border-line-strong hover:text-fg disabled:opacity-40"><ArrowLeft size={13} /></button>
      <button type="button" aria-label="Navigate forward" title="Forward" disabled={state.kind !== "ready"} onClick={() => triggerNavAction("forward")} className="grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-elevated/70 text-muted hover:border-line-strong hover:text-fg disabled:opacity-40"><ArrowRight size={13} /></button>
      <button type="button" aria-label="Reload tab" title="Reload" disabled={state.kind !== "ready"} onClick={() => triggerNavAction("reload")} className="grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-elevated/70 text-muted hover:border-line-strong hover:text-fg disabled:opacity-40"><RotateCw size={12} /></button>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-app/75 px-2.5 py-1 text-fg focus-within:border-line-strong">
        {tab.url?.startsWith("https://") ? <Lock size={11} className="shrink-0 text-emerald-400" /> : <Globe size={11} className="shrink-0 opacity-60" />}
        <input type="text" aria-label="Open URL" value={watchUrl} onChange={(e) => setWatchUrl(e.target.value)} placeholder="Search or enter https://..." className="w-0 min-w-0 flex-1 bg-transparent font-mono text-[12px] text-fg outline-none placeholder:text-faint" />
      </div>
      {state.kind === "ready" && <button type="submit" disabled={pending} className="h-7 shrink-0 rounded-lg border border-line bg-elevated px-3 text-[12px] font-medium text-fg hover:border-line-strong hover:bg-hover disabled:opacity-40">Go</button>}
    </form>}
    {browserMode === "chrome" ? (
      <main className="scroll-thin min-h-0 flex-1 overflow-y-auto bg-chat p-4 sm:p-6">
        <div className="mx-auto max-w-2xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-elevated/80 p-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Compass size={18} className={chromeStatus?.connected ? "text-emerald-400" : "text-muted"} />
                <h2 className="text-[15px] font-semibold">Chrome Side-Panel Companion</h2>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${chromeStatus?.connected ? "bg-emerald-500/15 text-emerald-300" : "bg-card text-muted"}`}>
                  {chromeStatus?.connected ? `Connected · ${chromeStatus.clientCount}` : "Not connected"}
                </span>
              </div>
              <p className="mt-1 text-[12.5px] text-muted">Let Bots read open tabs, fill Vault logins, and click inside your logged-in Chrome browser with per-site approval.</p>
            </div>
            <button
              type="button"
              disabled={chromeBusy}
              onClick={() => {
                setChromeBusy(true);
                void browserExtApi.createToken("Chrome Companion").then((created) => {
                  setIssuedToken(created.token);
                  return refreshChromeStatus();
                }).catch((e) => toast(e instanceof Error ? e.message : "Couldn't issue token")).finally(() => setChromeBusy(false));
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-pill px-3.5 text-[12.5px] font-medium text-pill-fg hover:opacity-90 disabled:opacity-40"
            >
              <Plus size={14} /> {chromeBusy ? "Issuing…" : "Generate Pair Token"}
            </button>
          </div>
          {issuedToken && (
            <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2 font-medium text-emerald-200">
                <span>Extension Pairing Token (copy into side panel)</span>
                <button type="button" onClick={() => { void navigator.clipboard?.writeText(issuedToken); toast("Copied pairing token"); }} className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 px-2 py-1 text-[11.5px] hover:bg-emerald-500/20"><Copy size={12} /> Copy</button>
              </div>
              <code className="mt-1.5 block break-all rounded-lg bg-black/40 px-2.5 py-1.5 font-mono text-[11.5px] text-emerald-100">{issuedToken}</code>
            </div>
          )}
          {(chromeStatus?.pending.length ?? 0) > 0 && (
            <section className="space-y-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-amber-200"><ShieldAlert size={15} /> Pending Site Permission Requests</div>
              {chromeStatus!.pending.map((req) => (
                <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-app/75 p-3 text-[12.5px]">
                  <div className="min-w-0">
                    <div className="font-medium text-fg">{req.origin}</div>
                    <div className="text-[11.5px] text-muted">Requested action: {req.action}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(["once", "allow", "deny"] as BrowserSiteDecision[]).map((decision) => (
                      <button key={decision} type="button" onClick={() => void browserExtApi.resolveApproval(req.id, decision).then(refreshChromeStatus)} className={`h-7 rounded-lg px-2.5 text-[11.5px] font-medium ${decision === "allow" ? "bg-pill text-pill-fg" : decision === "deny" ? "border border-danger/40 text-danger hover:bg-danger/10" : "border border-line bg-elevated text-fg"}`}>
                        {decision === "once" ? "Allow once" : decision === "allow" ? "Always allow" : "Block"}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}
          <section className="rounded-2xl border border-line bg-elevated/60 p-4">
            <h3 className="text-[13px] font-semibold">Open Chrome Tabs ({chromeStatus?.tabs.length ?? 0})</h3>
            {chromeStatus?.tabs.length ? (
              <ul className="mt-2.5 divide-y divide-line/60">
                {chromeStatus.tabs.map((ct) => (
                  <li key={ct.tabId} className="flex items-center justify-between gap-2 py-2 text-[12.5px]">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-fg">{ct.title || ct.url}</div>
                      <div className="truncate font-mono text-[11px] text-muted">{ct.url}</div>
                    </div>
                    {ct.active && <span className="shrink-0 rounded-full bg-active px-2 py-0.5 text-[10.5px] font-medium text-fg">Active</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[12.5px] text-muted">Load <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11.5px]">extensions/chrome/</code> as an unpacked extension in <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11.5px]">chrome://extensions</code> and paste a Pair Token to mirror live tabs here.</p>
            )}
          </section>
          <section className="rounded-2xl border border-line bg-elevated/60 p-4">
            <h3 className="text-[13px] font-semibold">Saved Site Permissions ({chromeStatus?.permissions.length ?? 0})</h3>
            {chromeStatus?.permissions.length ? (
              <ul className="mt-2.5 divide-y divide-line/60">
                {chromeStatus.permissions.map((perm) => (
                  <li key={perm.origin} className="flex items-center justify-between gap-2 py-2 text-[12.5px]">
                    <span className="truncate font-mono">{perm.origin}</span>
                    <div className="flex items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] ${perm.decision === "allow" ? "bg-emerald-500/15 text-emerald-300" : "bg-danger/15 text-danger"}`}>{perm.decision}</span>
                      <button type="button" aria-label={`Remove ${perm.origin}`} onClick={() => void browserExtApi.deletePermission(perm.origin).then(refreshChromeStatus)} className="text-muted hover:text-danger"><Trash2 size={13} /></button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[12.5px] text-muted">No origin rules saved yet. First interaction on any site will ask before acting.</p>
            )}
          </section>
        </div>
      </main>
    ) : (
    <main className="relative flex min-h-0 flex-1 flex-row bg-chat">
      <div className="relative flex min-w-0 flex-1 flex-col">
        {state.kind === "error" && <div role="alert" className="shrink-0 border-b border-line bg-danger/10 px-4 py-2 text-[12.5px] text-danger">{state.message}<button type="button" onClick={() => void refresh()} className="ml-3 underline">Retry</button></div>}
        {error && <p role="alert" className="shrink-0 border-b border-line bg-danger/10 px-4 py-2 text-[12.5px] text-danger">{error}</p>}
        {tab?.status === "Loading" && <p role="status" className="shrink-0 border-b border-line/60 bg-elevated/40 px-4 py-1 text-[12px] text-muted">Loading page…</p>}
        {tab?.error && <p role="status" className="shrink-0 break-words border-b border-line bg-elevated/60 px-4 py-1.5 text-[12.5px] text-muted">{tab.download ? `Download started: ${tab.download.fileName}.` : `Page failed to load: ${tab.error}`}</p>}
        {state.kind === "loading" ? <div className="grid flex-1 place-items-center"><Spinner size={20} /></div> : tab ? <div className="relative flex min-h-0 flex-1 flex-col">
          <ComputerScreen key={`${streamKey}:${control}`} threadId={threadId} tabId={tab.tabId} url={tab.url} interactive={control} onControl={setOwnership} onLog={appendLog} onInspector={setInspectorData} pendingNavigateUrl={pendingNavUrl} onPendingNavigated={() => setPendingNavUrl(null)} pendingAction={pendingAction} onPendingActionDone={() => setPendingAction(null)} className="min-h-0 flex-1" />
          {state.kind === "ready" && !control && !tab.error && (!tab.url || tab.url === "about:blank") && <div className="absolute inset-0 z-10 grid place-items-center bg-chat/95 p-6 text-center backdrop-blur-sm">
            <div className="ob-panel-enter w-full max-w-lg rounded-2xl border border-line bg-elevated p-6 text-fg shadow-[var(--shadow-pop)]">
              <span className="workspace-brand-mark mx-auto mb-3 grid size-11 place-items-center rounded-xl text-fg"><Globe size={22} /></span>
              <h2 className="text-[16px] font-semibold">Pixza Browser Workspace</h2>
              <p className="mt-1.5 text-[13px] leading-5 text-muted">Search the web, open an app bookmark, or let {bot.name} browse and fill logins from your Vault.</p>
              <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); launchUrl(quickUrl); }}>
                <input type="text" value={quickUrl} onChange={(e) => setQuickUrl(e.target.value)} placeholder="Search or enter https://..." className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-app/75 px-3.5 text-[13.5px] text-fg outline-none focus:border-line-strong" />
                <button type="submit" disabled={!quickUrl.trim()} className="h-10 shrink-0 rounded-xl bg-pill px-4 text-[13px] font-medium text-pill-fg disabled:opacity-40">Go</button>
              </form>
              {quickUrlError && <p role="alert" className="mt-2 text-[12px] text-danger">{quickUrlError}</p>}
              <div className="mt-4 grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
                {BOOKMARKS.map((bm) => (
                  <button key={bm.url} type="button" onClick={() => launchUrl(bm.url)} className="flex items-center justify-center gap-1.5 rounded-xl border border-line bg-card/80 px-3 py-2 text-muted transition-colors hover:border-line-strong hover:text-fg">
                    <Globe size={12} className="shrink-0 opacity-70" />
                    <span className="truncate">{bm.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>}
        </div> : <div className="grid flex-1 place-items-center px-6 text-center text-[14.5px] text-muted"><div className="ob-panel-enter max-w-sm rounded-2xl border border-line bg-elevated/60 p-6"><Monitor size={28} className="mx-auto mb-3 opacity-70" /><p className="font-medium text-fg">{state.kind === "error" ? "Browser unavailable" : "No browser tabs open"}</p><p className="mt-1.5 text-[13px] leading-5">{index?.tabs.some(tab => tab.runtime !== "server") ? "This Bot has a desktop browser session. Watch it on its host machine, or open a built-in server tab here." : "Open a built-in browser tab for this Bot to watch or take control."}</p>{state.kind === "ready" && <button type="button" onClick={() => void open()} disabled={pending} className="mx-auto mt-4 inline-flex h-9 items-center gap-2 rounded-full bg-pill px-4 text-[13px] font-medium text-pill-fg disabled:opacity-40">{pending ? <Spinner size={14} /> : <Plus size={15} />} {pending ? "Opening browser…" : "Open browser"}</button>}</div></div>}
      </div>
      {inspectorOpen && <aside aria-label="Browser inspector" className="flex w-80 shrink-0 flex-col border-l border-line bg-sidebar p-3 text-[12px] text-fg max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-20">
        <div className="mb-2 flex items-center justify-between font-medium"><span>Browser Inspector</span><button type="button" onClick={() => setInspectorOpen(false)} className="text-muted hover:text-fg"><X size={14} /></button></div>
        {tab ? <dl className="space-y-1.5 border-b border-line pb-3">
          <div><dt className="text-muted">Tab ID</dt><dd className="font-mono break-all">{tab.tabId}</dd></div>
          <div><dt className="text-muted">Status</dt><dd>{tab.status}</dd></div>
          <div><dt className="text-muted">Profile</dt><dd>{profileLabel(tab.profileId)}</dd></div>
          <div><dt className="text-muted">URL</dt><dd className="break-all">{tab.url || "—"}</dd></div>
          <div><dt className="text-muted">Controller</dt><dd>{ownership?.controller ?? (control ? "requesting" : "watching")}</dd></div>
          {tab.download && <div><dt className="text-muted">Download</dt><dd>{tab.download.fileName}</dd></div>}
        </dl> : <p className="border-b border-line pb-3 text-muted">No active server tab.</p>}
        <div className="mt-2 flex shrink-0 gap-1 border-b border-line pb-2 text-[11px]">
          <button type="button" onClick={() => setInspectorTab("activity")} className={`rounded-md px-2 py-1 font-medium ${inspectorTab === "activity" ? "bg-active text-fg" : "text-muted hover:text-fg"}`}>Activity log</button>
          <button type="button" onClick={() => setInspectorTab("console")} className={`rounded-md px-2 py-1 font-medium ${inspectorTab === "console" ? "bg-active text-fg" : "text-muted hover:text-fg"}`}>Console ({inspectorData.console.length})</button>
          <button type="button" onClick={() => setInspectorTab("network")} className={`rounded-md px-2 py-1 font-medium ${inspectorTab === "network" ? "bg-active text-fg" : "text-muted hover:text-fg"}`}>Network ({inspectorData.network.length})</button>
        </div>
        <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
          {inspectorTab === "activity" && (
            <>
              <div className="sr-only">Activity log</div>
              {logs.length ? <ul className="space-y-1 font-mono text-[11px] text-muted">{logs.map((line, i) => <li key={i} className="break-all">{line}</li>)}</ul> : <p className="text-faint">No user actions recorded yet.</p>}
            </>
          )}
          {inspectorTab === "console" && (
            inspectorData.console.length ? <ul className="space-y-1.5 font-mono text-[11px]">
              {inspectorData.console.map((entry) => (
                <li key={entry.id} className={`break-all rounded px-1.5 py-1 ${entry.level === "error" ? "bg-danger/10 text-danger" : entry.level === "warning" ? "bg-amber-500/10 text-amber-300" : "bg-card/60 text-muted"}`}>
                  <span className="opacity-70">[{entry.level}] </span>{entry.text}
                </li>
              ))}
            </ul> : <p className="text-faint">No console output captured yet.</p>
          )}
          {inspectorTab === "network" && (
            inspectorData.network.length ? <ul className="space-y-1 font-mono text-[11px]">
              {inspectorData.network.map((req) => (
                <li key={req.id} className="flex items-start justify-between gap-2 rounded bg-card/50 px-1.5 py-1">
                  <span className="min-w-0 break-all text-muted">{req.method} {req.url}</span>
                  <span className={`shrink-0 ${req.failed ? "text-danger" : "text-emerald-300"}`}>{req.status ?? "ERR"}</span>
                </li>
              ))}
            </ul> : <p className="text-faint">No network requests captured yet.</p>
          )}
        </div>
      </aside>}
    </main>
    )}
    <footer className="flex h-9 shrink-0 items-center justify-between gap-3 border-t border-line bg-sidebar px-3.5 text-[11.5px] text-muted">
      <div className="flex min-w-0 items-center gap-2">
        <span className={`size-2 shrink-0 rounded-full ${controlling ? "bg-success" : control ? "bg-attention" : "bg-faint"}`} aria-hidden="true" />
        <span role="status" className="font-medium text-fg">{tab ? statusText : "Browser"}</span>
        {tab && <span className="truncate">· {profileLabel(tab.profileId)}</span>}
        {threadTarget(threadId).environmentId && <span className="hidden sm:inline">· Linked environment</span>}
      </div>
      <span className="hidden truncate sm:inline">{controlling ? "Click page to type & scroll directly" : "Click Take control to interact"}</span>
    </footer>
  </div>;
}

/** The full-page remote desktop. Its own page (noVNC, say) handles watching and control. */
function DesktopView({ bot, url }: { bot: Bot; url: string }) {
  const status = useApp(s => botStatus(bot, s));
  const close = () => openDialog(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return <div role="dialog" aria-modal="true" aria-label={`${bot.name}’s remote desktop`} className="fixed inset-0 z-50 flex flex-col bg-black text-white" style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
    <header className="flex min-h-16 shrink-0 items-center gap-3 px-4 py-3">
      <button type="button" aria-label="Back to conversation" onClick={close} className="grid size-11 shrink-0 place-items-center rounded-full border border-white/15 bg-white/10"><ArrowLeft size={23} /></button>
      <ActivityAvatar threadId={bot.mainThreadId} status={status} shape={bot.shape} color={bot.color} picture={bot.avatarImage} petdex={bot.avatarPetdex} size={28} />
      <span className="min-w-0 flex-1 truncate text-[18px]">{bot.name}</span>
      <a href={url} target="_blank" rel="noreferrer" className="shrink-0 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-[13px]">Open in new tab</a>
    </header>
    <iframe title={`${bot.name}’s remote desktop`} src={url} allow="clipboard-read; clipboard-write; fullscreen" className="min-h-0 w-full flex-1 border-0 bg-black" />
  </div>;
}
