import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, Pause, Play, Plus, X } from "lucide-react";
import { botReferenceKey, selectThread, useApp } from "../store";
import { taskQueueApi, type TaskQueueItem } from "../lib/phase3";
import { isSettled } from "../store/botsSlice";
import { readThreadGroupsSetting } from "../store/threadsSlice";
import { timeAgo } from "../lib/projects";
import { threadTarget } from "../lib/t3";
import { groupedList, placeDifferences, placeOf } from "../lib/threadGroups";
import type { ThreadGroup } from "../lib/types";
import { WORK_DAY, type WorkRow } from "../lib/workOverview";
import { Avatar } from "./Avatar";
import { useWorkRows } from "./useWorkOverview";
import { PendingThreadCards } from "./RunControls";
import { ThreadGroupHeading, ThreadPlaceDetail } from "./ThreadGroupHeading";

const groups = [
  { id: "needs", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "done", label: "Done" },
] as const;
type Filter = "all" | (typeof groups)[number]["id"];
const filters: { id: Filter; label: string }[] = [{ id: "all", label: "All" }, ...groups];
const step = (key: string) => key === "j" || key === "ArrowDown" ? 1 : key === "k" || key === "ArrowUp" ? -1 : 0;

function elapsed(at: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (!Number.isFinite(minutes)) return null;
  if (minutes === 0) return "<1m";
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** A T3 thread group's rows in one section. Each row shows only what differs from its siblings. */
function WorkGroup({ group, rows, now }: { group: ThreadGroup; rows: WorkRow[]; now: number }) {
  const threads = useApp((s) => s.threads);
  const show = placeDifferences(rows.map((row) => row.place ?? placeOf(undefined)));
  // Settle leaves a Bot's own conversation open.
  const settle = rows.filter((row) => threadTarget(row.id).threadId !== row.bot.mainThreadId && !isSettled(threads[row.id])).map((row) => row.id);
  return <li data-work-group={group.id} className="min-w-0 border-b border-line last:border-b-0">
    <ThreadGroupHeading group={group} rows={rows.map((row) => ({ key: row.id, title: row.title }))} settle={settle} />
    <ul aria-label={`Group ${group.name}`} className="ml-3.5 min-w-0 border-l border-line pl-1">
      {rows.map((row) => <WorkItem key={row.id} row={row} now={now} place={row.place && <ThreadPlaceDetail place={row.place} show={show} />} />)}
    </ul>
  </li>;
}

function WorkItem({ row, now, place }: { row: WorkRow; now: number; place?: ReactNode }) {
  const { bot, id, title, status, at } = row;
  const target = threadTarget(id);
  const route = new URLSearchParams({ bot: botReferenceKey(bot), thread: target.threadId });
  if (target.environmentId) route.set("environment", target.environmentId);
  const threadLink = `/api/thread-link?environmentId=${encodeURIComponent(target.environmentId ?? "")}&threadId=${encodeURIComponent(target.threadId)}`;
  const href = row.inApp ? `?${route}` : threadLink;
  const detail = row.group === "working" && at ? elapsed(at, now) : row.group === "done" || row.status === "Failed" ? timeAgo(row.at, now) : null;
  return <li className="min-w-0 border-b border-line last:border-b-0">
    <a href={href} target={row.inApp ? undefined : "_blank"} rel={row.inApp ? undefined : "noreferrer"} data-work-row className="flex min-h-14 min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent" onClick={(event) => {
      if (row.inApp && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        selectThread(bot, id);
      }
    }}>
      <Avatar shape={bot.shape} color={bot.color} picture={bot.avatarImage} petdex={bot.avatarPetdex} size={32} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[14px] leading-5">{title}</span>
        {place
          ? <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] leading-[18px] text-muted"><span className="max-w-full truncate">{bot.name}</span>{place}</span>
          : <span className="block truncate text-[12.5px] leading-[18px] text-muted">{bot.name}</span>}
      </span>
      <span className="flex shrink-0 flex-col items-end text-[12px]">
        <span className={clsx(status === "Needs you" ? "text-attention" : status === "Failed" ? "text-danger" : status === "Completed" ? "text-success" : "text-muted")}>{status}</span>
        {detail && <time dateTime={at ?? undefined} className="tabular-nums text-muted">{detail}</time>}
      </span>
      <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-muted" />
    </a>
    {row.group === "needs" && row.request && (row.request.kind === "inline"
      ? <PendingThreadCards bot={bot} threadId={id} requestId={row.request.id} />
      : <a className="mx-3 mb-2 inline-flex min-h-10 items-center text-[13px] text-accent underline" target="_blank" rel="noreferrer"
          href={`${threadLink}&handoff=t3`}>Respond in Pixza Engine</a>)}
  </li>;
}

function TaskQueuePanel() {
  const botsMap = useApp((s) => s.bots);
  const bots = useMemo(() => Object.values(botsMap).filter((b) => !b.hidden), [botsMap]);
  const [items, setItems] = useState<TaskQueueItem[] | null>(null);
  const [botSlug, setBotSlug] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await taskQueueApi.list();
      setItems(res.items.filter((i) => !["done", "canceled", "failed"].includes(i.status)));
    } catch {
      /* queue API not present in isolated tests */
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (items === null) return null;

  const targetBot = botSlug || bots[0]?.slug || "";
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Task queue" className="border-t border-line pt-4">
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 className="text-[13.5px] font-medium">Task Queue ({items.length})</h2>
      </div>
      {bots.length > 0 && (
        <form
          className="mb-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!targetBot || !prompt.trim()) return;
            void act(async () => {
              await taskQueueApi.enqueue({ botSlug: targetBot, prompt: prompt.trim() });
              setPrompt("");
            });
          }}
        >
          <select
            aria-label="Queue target Bot"
            value={targetBot}
            onChange={(e) => setBotSlug(e.target.value)}
            className="settings-input h-9 text-[12.5px]"
          >
            {bots.map((b) => (
              <option key={b.slug} value={b.slug}>{b.name}</option>
            ))}
          </select>
          <input
            type="text"
            aria-label="Queue task prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Queue a prompt for a Bot…"
            className="settings-input h-9 min-w-48 flex-1 text-[13px]"
          />
          <button
            type="submit"
            disabled={busy || !targetBot || !prompt.trim()}
            className="inline-flex h-9 items-center gap-1 rounded-full bg-pill px-3.5 text-[12.5px] font-medium text-pill-fg disabled:opacity-40"
          >
            <Plus size={14} /> Queue
          </button>
        </form>
      )}
      {items.length > 0 && (
        <ul className="rounded-2xl border border-line bg-card p-1">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5 text-[13px] last:border-0">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{item.prompt}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                  <span>Bot: {bots.find((b) => b.slug === item.botSlug)?.name ?? item.botSlug}</span>
                  <span className={clsx("rounded-full px-1.5 py-0.5 text-[10.5px] font-medium", item.status === "running" ? "bg-success/15 text-success" : item.status === "paused" ? "bg-attention/15 text-attention" : "bg-pill-soft text-muted")}>{item.status}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {bots.length > 1 && item.status !== "running" && (
                  <select
                    aria-label={`Reassign task ${item.id}`}
                    disabled={busy}
                    value={item.botSlug}
                    onChange={(e) => void act(() => taskQueueApi.reassign(item.id, e.target.value))}
                    className="settings-input h-7 text-[11.5px]"
                  >
                    {bots.map((b) => (
                      <option key={b.slug} value={b.slug}>{b.name}</option>
                    ))}
                  </select>
                )}
                {item.status === "queued" && (
                  <button type="button" aria-label="Pause task" disabled={busy} onClick={() => void act(() => taskQueueApi.pause(item.id))} className="rounded p-1.5 text-muted hover:bg-hover"><Pause size={13} /></button>
                )}
                {item.status === "paused" && (
                  <button type="button" aria-label="Resume task" disabled={busy} onClick={() => void act(() => taskQueueApi.resume(item.id))} className="rounded p-1.5 text-muted hover:bg-hover"><Play size={13} /></button>
                )}
                {item.status !== "running" && (
                  <>
                    <button type="button" aria-label="Move task up" disabled={busy} onClick={() => void act(() => taskQueueApi.move(item.id, "up"))} className="rounded p-1.5 text-muted hover:bg-hover"><ArrowUp size={13} /></button>
                    <button type="button" aria-label="Move task down" disabled={busy} onClick={() => void act(() => taskQueueApi.move(item.id, "down"))} className="rounded p-1.5 text-muted hover:bg-hover"><ArrowDown size={13} /></button>
                  </>
                )}
                <button type="button" aria-label="Cancel task" disabled={busy} onClick={() => void act(() => taskQueueApi.cancel(item.id))} className="rounded p-1.5 text-muted hover:bg-hover hover:text-danger"><X size={13} /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WorkPage({ onBack }: { onBack?: () => void }) {
  const rows = useWorkRows();
  const [now, setNow] = useState(Date.now);
  const [filter, setFilter] = useState<Filter>("all");
  const list = useRef<HTMLDivElement>(null);
  // Thread groups may have been turned on or off in T3 Code since each machine was last read.
  useEffect(() => {
    void readThreadGroupsSetting();
    for (const machine of useApp.getState().machines ?? []) {
      if (!machine.local && machine.route === "direct" && machine.status === "online") void readThreadGroupsSetting(machine.environmentId);
    }
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  // j/k or the arrow keys move between rows; Enter opens the focused one. Typing in a card is left alone.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const delta = step(event.key);
      if (!delta || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || useApp.getState().dialog) return;
      if (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable=true]")) return;
      const links = [...list.current?.querySelectorAll<HTMLElement>("[data-work-row]") ?? []];
      if (!links.length) return;
      event.preventDefault();
      const index = links.indexOf(document.activeElement as HTMLElement);
      links[index < 0 ? delta > 0 ? 0 : links.length - 1 : Math.min(links.length - 1, Math.max(0, index + delta))].focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const visible = rows.filter((row) => row.group !== "done" || Date.parse(row.at) >= now - WORK_DAY);
  const count = (id: Filter) => id === "all" ? visible.length : visible.filter((row) => row.group === id).length;
  const shown = groups.filter(({ id }) => filter === "all" || filter === id);
  return <div className="flex min-w-0 flex-1 flex-col bg-chat">
    <header className="flex min-h-[54px] shrink-0 items-center gap-2 border-b border-line bg-chat/90 px-3 py-2 backdrop-blur-md sm:px-6">
      {onBack && <button className="grid size-10 place-items-center rounded-full hover:bg-hover" aria-label="Back" onClick={onBack}><ArrowLeft size={20} aria-hidden="true" /></button>}
      <h1 className="text-[17px] font-semibold tracking-tight">Work</h1>
      <div className="ml-auto hidden items-center gap-2 text-[12px] text-muted sm:flex">
        <span className="rounded-full border border-line bg-elevated/70 px-2.5 py-0.5 tabular-nums">{count("needs")} needs you</span>
        <span className="rounded-full border border-line bg-elevated/70 px-2.5 py-0.5 tabular-nums">{count("working")} active</span>
      </div>
    </header>
    <div ref={list} aria-keyshortcuts="j k ArrowDown ArrowUp" className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-8 sm:px-6 sm:pt-6">
      <div className="ob-panel-enter mx-auto flex max-w-[760px] flex-col gap-5">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {filters.map(({ id, label }) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}
            className={clsx("rounded-full border px-3 py-1 text-[13px] transition-colors", filter === id ? "border-transparent bg-pill text-pill-fg" : "border-line bg-elevated/55 text-muted hover:border-line-strong hover:text-fg")}>
            {label} <span className="tabular-nums opacity-70">{count(id)}</span>
          </button>)}
        </div>
        {!shown.some(({ id }) => count(id)) && <p className="px-1 text-[13.5px] text-muted">{filter === "needs" ? "Nothing needs you." : "No work to show."}</p>}
        {shown.map(({ id, label }) => {
          const items = visible.filter((row) => row.group === id);
          if (!items.length) return null;
          return <section key={id} aria-labelledby={`work-${id}`}>
            <h2 id={`work-${id}`} className={clsx("mb-2 px-1 text-[13.5px] font-medium", filter !== "all" && "sr-only")}>{label}</h2>
            <ul className="rounded-2xl border border-line bg-card p-1">
              {groupedList(items, (row) => row.threadGroup ?? null).map((entry) => entry.kind === "row"
                ? <WorkItem key={entry.row.id} row={entry.row} now={now} />
                : <WorkGroup key={`group:${entry.group.id}`} group={entry.group} rows={entry.rows} now={now} />)}
            </ul>
          </section>;
        })}
        <TaskQueuePanel />
      </div>
    </div>
  </div>;
}
