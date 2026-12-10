import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import os from "node:os";
import path from "node:path";
import type { WebSocket } from "ws";

type NavStatus =
  | { _tag: "Idle" }
  | { _tag: "Loading"; url: string; title: string }
  | { _tag: "Success"; url: string; title: string }
  | { _tag: "LoadFailed"; url: string; title: string; description: string; download: null };

export type ConsoleEntry = {
  id: string;
  level: string;
  text: string;
  at: string;
};

export type NetworkEntry = {
  id: string;
  method: string;
  url: string;
  status: number | null;
  failed: boolean;
  at: string;
};

export type NativeBrowserTab = {
  threadId: string;
  tabId: string;
  runtime: "server";
  profileId: string | null;
  navStatus: NavStatus;
  cdpTargetId: string;
  cdpWs: globalThis.WebSocket | null;
  pendingCdp: Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>;
  nextCdpId: number;
  controller: WebSocket | null;
  viewers: Set<WebSocket>;
  consoleLogs: ConsoleEntry[];
  networkLogs: NetworkEntry[];
  reqPending: Map<string, { method: string; url: string }>;
};

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
  });
}

export function findBrowserExecutable(): string | null {
  if (process.env.PIXZA_BROWSER_BIN && existsSync(process.env.PIXZA_BROWSER_BIN)) {
    return process.env.PIXZA_BROWSER_BIN;
  }
  const candidates: string[] = [];
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    const pwDir = path.join(localAppData, "ms-playwright");
    if (existsSync(pwDir)) {
      try {
        for (const entry of readdirSync(pwDir).sort().reverse()) {
          if (entry.startsWith("chromium-")) {
            candidates.push(path.join(pwDir, entry, "chrome-win64", "chrome.exe"));
            candidates.push(path.join(pwDir, entry, "chrome-win", "chrome.exe"));
          }
        }
      } catch {
        // ignore
      }
    }
    candidates.push(
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
  } else {
    candidates.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser");
  }
  return candidates.find((p) => existsSync(p)) ?? null;
}

export function createNativeBrowserService(profileRootDir: string) {
  const serverEpoch = randomUUID();
  let revision = 1;
  let browserProc: ChildProcess | null = null;
  let cdpPort: number | null = null;
  let browserLaunching: Promise<number> | null = null;
  const tabs = new Map<string, NativeBrowserTab>();
  const listeners = new Set<(event: Record<string, unknown>) => void>();

  const snapshotOf = (t: NativeBrowserTab) => ({
    threadId: t.threadId,
    tabId: t.tabId,
    runtime: t.runtime,
    profileId: t.profileId,
    navStatus: t.navStatus,
  });

  const emit = (ev: Record<string, unknown>) => {
    revision++;
    const full = { serverEpoch, revision, ...ev };
    for (const cb of listeners) {
      try {
        cb(full);
      } catch {
        // ignore
      }
    }
  };

  async function ensureBrowser(): Promise<number> {
    if (cdpPort !== null && browserProc && !browserProc.killed) return cdpPort;
    if (browserLaunching) return browserLaunching;

    browserLaunching = (async () => {
      const exe = findBrowserExecutable();
      if (!exe) throw new Error("No Chromium/Chrome/Edge browser executable found on this machine.");
      const port = await freePort();
      const userDataDir = path.join(profileRootDir, "native-browser-profile");
      mkdirSync(userDataDir, { recursive: true });
      const proc = spawn(
        exe,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-first-run",
          "--no-default-browser-check",
          `--remote-debugging-port=${port}`,
          `--user-data-dir=${userDataDir}`,
          "--window-size=1280,800",
          "about:blank",
        ],
        { stdio: "ignore", windowsHide: true },
      );
      browserProc = proc;
      cdpPort = port;
      proc.on("exit", () => {
        if (browserProc === proc) {
          browserProc = null;
          cdpPort = null;
        }
      });

      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
          if (res.ok) return port;
        } catch {
          // retry
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error("Headless Chromium did not open its debugging port in time.");
    })().finally(() => {
      browserLaunching = null;
    });

    return browserLaunching;
  }

  async function cdpCall(tab: NativeBrowserTab, method: string, params: Record<string, unknown> = {}): Promise<any> {
    if (!tab.cdpWs || tab.cdpWs.readyState !== 1) throw new Error("Tab CDP socket closed");
    const id = tab.nextCdpId++;
    tab.cdpWs.send(JSON.stringify({ id, method, params }));
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        tab.pendingCdp.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, 10_000);
      tab.pendingCdp.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
  }

  async function open({ threadId, profileId = "default" }: { threadId: string; profileId?: string | null }) {
    const port = await ensureBrowser();
    const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" }).catch(() =>
      fetch(`http://127.0.0.1:${port}/json/new?about:blank`),
    );
    if (!res.ok) throw new Error("Failed to open headless browser tab.");
    const info = (await res.json()) as { id: string; webSocketDebuggerUrl: string };
    const ws = new globalThis.WebSocket(info.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("Tab CDP connection failed")), { once: true });
    });

    const tab: NativeBrowserTab = {
      threadId,
      tabId: randomUUID(),
      runtime: "server",
      profileId: profileId ?? "default",
      navStatus: { _tag: "Idle" },
      cdpTargetId: info.id,
      cdpWs: ws,
      pendingCdp: new Map(),
      nextCdpId: 1,
      controller: null,
      viewers: new Set(),
      consoleLogs: [],
      networkLogs: [],
      reqPending: new Map(),
    };

    const broadcastInspector = () => {
      const payload = JSON.stringify({
        type: "inspector",
        console: tab.consoleLogs,
        network: tab.networkLogs,
      });
      for (const viewer of tab.viewers) {
        if (viewer.readyState === viewer.OPEN) viewer.send(payload);
      }
    };

    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
        if (typeof msg.id === "number" && tab.pendingCdp.has(msg.id)) {
          const p = tab.pendingCdp.get(msg.id)!;
          tab.pendingCdp.delete(msg.id);
          if (msg.error) p.reject(new Error(String(msg.error.message ?? "CDP error")));
          else p.resolve(msg.result);
        } else if (msg.method === "Page.frameNavigated" && !msg.params?.frame?.parentId) {
          const frameUrl = String(msg.params?.frame?.url ?? "about:blank");
          const frameTitle = String(msg.params?.frame?.name || frameUrl);
          tab.navStatus = frameUrl === "about:blank"
            ? { _tag: "Idle" }
            : { _tag: "Success", url: frameUrl, title: frameTitle };
          emit({ type: "navigated", threadId, tabId: tab.tabId, snapshot: snapshotOf(tab) });
        } else if (msg.method === "Runtime.consoleAPICalled") {
          const args = Array.isArray(msg.params?.args) ? msg.params.args : [];
          const text = args.map((a: any) => String(a?.value ?? a?.description ?? a?.type ?? "")).filter(Boolean).join(" ").slice(0, 400);
          if (text) {
            tab.consoleLogs.unshift({
              id: randomUUID(),
              level: String(msg.params?.type ?? "log"),
              text,
              at: new Date().toISOString(),
            });
            if (tab.consoleLogs.length > 60) tab.consoleLogs.length = 60;
            broadcastInspector();
          }
        } else if (msg.method === "Runtime.exceptionThrown") {
          const ex = msg.params?.exceptionDetails;
          const text = String(ex?.exception?.description ?? ex?.text ?? "Uncaught exception").slice(0, 400);
          tab.consoleLogs.unshift({ id: randomUUID(), level: "error", text, at: new Date().toISOString() });
          if (tab.consoleLogs.length > 60) tab.consoleLogs.length = 60;
          broadcastInspector();
        } else if (msg.method === "Network.requestWillBeSent") {
          const reqId = String(msg.params?.requestId ?? "");
          if (reqId) {
            tab.reqPending.set(reqId, {
              method: String(msg.params?.request?.method ?? "GET"),
              url: String(msg.params?.request?.url ?? ""),
            });
            if (tab.reqPending.size > 200) tab.reqPending.clear();
          }
        } else if (msg.method === "Network.responseReceived") {
          const reqId = String(msg.params?.requestId ?? "");
          const reqMeta = tab.reqPending.get(reqId);
          const url = String(msg.params?.response?.url ?? reqMeta?.url ?? "");
          const status = Number(msg.params?.response?.status ?? 0) || null;
          if (url && !url.startsWith("data:")) {
            tab.networkLogs.unshift({
              id: reqId || randomUUID(),
              method: reqMeta?.method ?? "GET",
              url: url.slice(0, 260),
              status,
              failed: status !== null && status >= 400,
              at: new Date().toISOString(),
            });
            if (tab.networkLogs.length > 60) tab.networkLogs.length = 60;
            broadcastInspector();
          }
        } else if (msg.method === "Network.loadingFailed") {
          const reqId = String(msg.params?.requestId ?? "");
          const reqMeta = tab.reqPending.get(reqId);
          if (reqMeta?.url && !reqMeta.url.startsWith("data:")) {
            tab.networkLogs.unshift({
              id: reqId || randomUUID(),
              method: reqMeta.method,
              url: reqMeta.url.slice(0, 260),
              status: null,
              failed: true,
              at: new Date().toISOString(),
            });
            if (tab.networkLogs.length > 60) tab.networkLogs.length = 60;
            broadcastInspector();
          }
        }
      } catch {
        // ignore
      }
    });

    tabs.set(tab.tabId, tab);
    await cdpCall(tab, "Page.enable").catch(() => {});
    await cdpCall(tab, "Runtime.enable").catch(() => {});
    await cdpCall(tab, "Network.enable").catch(() => {});
    await cdpCall(tab, "Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }).catch(() => {});

    const snap = snapshotOf(tab);
    emit({ type: "opened", threadId, tabId: tab.tabId, snapshot: snap });
    return snap;
  }

  async function close({ threadId, tabId }: { threadId: string; tabId: string }) {
    const tab = tabs.get(tabId);
    if (!tab || tab.threadId !== threadId) return { closed: false };
    tabs.delete(tabId);
    try { tab.cdpWs?.close(); } catch {}
    if (cdpPort !== null) {
      await fetch(`http://127.0.0.1:${cdpPort}/json/close/${encodeURIComponent(tab.cdpTargetId)}`).catch(() => {});
    }
    emit({ type: "closed", threadId, tabId });
    return { closed: true };
  }

  function list(threadId?: string) {
    const sessions = [...tabs.values()]
      .filter((t) => !threadId || t.threadId === threadId)
      .map(snapshotOf);
    return { serverEpoch, revision, sessions };
  }

  function subscribe(cb: (ev: Record<string, unknown>) => void) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  function handleStreamWs(ws: WebSocket, searchParams: URLSearchParams) {
    const threadId = searchParams.get("threadId") ?? "";
    const tabId = searchParams.get("tabId") ?? "";
    const quality = Math.min(95, Math.max(20, Number(searchParams.get("quality") ?? 70) || 70));
    const tab = tabs.get(tabId);
    if (!tab || (threadId && tab.threadId !== threadId)) {
      ws.close(4404, "Tab not found");
      return;
    }

    const sendJson = (obj: Record<string, unknown>) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
    };

    tab.viewers.add(ws);
    if (searchParams.get("interactive") === "true" && !tab.controller) {
      tab.controller = ws;
    }
    sendJson({
      type: "control",
      controller: tab.controller === ws ? "you" : tab.controller ? "another-viewer" : null,
      canOperate: true,
    });
    sendJson({
      type: "inspector",
      console: tab.consoleLogs,
      network: tab.networkLogs,
    });

    let alive = true;
    let ackPending = false;
    const captureLoop = async () => {
      while (alive && ws.readyState === ws.OPEN && tab.cdpWs?.readyState === 1) {
        if (!ackPending) {
          try {
            const shot = (await cdpCall(tab, "Page.captureScreenshot", { format: "jpeg", quality })) as { data?: string };
            if (shot?.data && alive && ws.readyState === ws.OPEN) {
              ackPending = true;
              ws.send(Buffer.from(shot.data, "base64"));
            }
          } catch {
            // ignore transient frame error
          }
        }
        await new Promise((r) => setTimeout(r, 220));
      }
    };
    void captureLoop();

    ws.on("message", (raw) => {
      let msg: Record<string, any>;
      try { msg = JSON.parse(raw.toString()); } catch { return; }

      switch (msg.type) {
        case "ack":
          ackPending = false;
          break;
        case "takeControl":
          if (tab.controller && tab.controller !== ws && tab.controller.readyState === ws.OPEN) {
            sendJson({ type: "control", controller: "another-viewer", canOperate: true });
          } else {
            tab.controller = ws;
            sendJson({ type: "control", controller: "you", canOperate: true });
          }
          break;
        case "releaseControl":
          if (tab.controller === ws) tab.controller = null;
          sendJson({ type: "control", controller: null, canOperate: true });
          break;
        case "navigate":
          if (typeof msg.url === "string" && msg.url.trim()) {
            const nextUrl = msg.url.trim();
            tab.navStatus = { _tag: "Loading", url: nextUrl, title: nextUrl };
            emit({ type: "navigated", threadId: tab.threadId, tabId: tab.tabId, snapshot: snapshotOf(tab) });
            void cdpCall(tab, "Page.navigate", { url: nextUrl }).then(async () => {
              const titleRes = (await cdpCall(tab, "Runtime.evaluate", { expression: "document.title" }).catch(() => null)) as { result?: { value?: string } } | null;
              tab.navStatus = { _tag: "Success", url: nextUrl, title: String(titleRes?.result?.value || nextUrl) };
              emit({ type: "navigated", threadId: tab.threadId, tabId: tab.tabId, snapshot: snapshotOf(tab) });
            }).catch((err) => {
              tab.navStatus = { _tag: "LoadFailed", url: nextUrl, title: nextUrl, description: String((err as Error).message || err), download: null };
              emit({ type: "failed", threadId: tab.threadId, tabId: tab.tabId, url: nextUrl, title: nextUrl, description: String((err as Error).message || err), download: null });
            });
          }
          break;
        case "back": {
          void cdpCall(tab, "Page.getNavigationHistory").then(async (hist) => {
            const idx = Number(hist?.currentIndex ?? 0);
            const entries = Array.isArray(hist?.entries) ? hist.entries : [];
            if (idx > 0 && entries[idx - 1]?.id !== undefined) {
              await cdpCall(tab, "Page.navigateToHistoryEntry", { entryId: entries[idx - 1].id });
            }
          }).catch(() => {});
          break;
        }
        case "forward": {
          void cdpCall(tab, "Page.getNavigationHistory").then(async (hist) => {
            const idx = Number(hist?.currentIndex ?? 0);
            const entries = Array.isArray(hist?.entries) ? hist.entries : [];
            if (idx + 1 < entries.length && entries[idx + 1]?.id !== undefined) {
              await cdpCall(tab, "Page.navigateToHistoryEntry", { entryId: entries[idx + 1].id });
            }
          }).catch(() => {});
          break;
        }
        case "reload":
          void cdpCall(tab, "Page.reload", { ignoreCache: false }).catch(() => {});
          break;
        case "mouse": {
          const action = String(msg.action ?? msg.event ?? "move");
          const typeMap: Record<string, string> = {
            down: "mousePressed",
            mousedown: "mousePressed",
            up: "mouseReleased",
            mouseup: "mouseReleased",
            move: "mouseMoved",
            mousemove: "mouseMoved",
          };
          const cdpType = typeMap[action] ?? "mouseMoved";
          void cdpCall(tab, "Input.dispatchMouseEvent", {
            type: cdpType,
            x: Number(msg.x ?? 0),
            y: Number(msg.y ?? 0),
            button: msg.button === "right" ? "right" : msg.button === "middle" ? "middle" : "left",
            buttons: typeof msg.buttons === "number" ? msg.buttons : undefined,
            modifiers: typeof msg.modifiers === "number" ? msg.modifiers : 0,
            clickCount: cdpType === "mouseMoved" ? 0 : Math.max(1, Number(msg.clickCount ?? 1)),
          }).catch(() => {});
          break;
        }
        case "wheel":
          void cdpCall(tab, "Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: Number(msg.x ?? 0),
            y: Number(msg.y ?? 0),
            deltaX: Number(msg.deltaX ?? 0),
            deltaY: Number(msg.deltaY ?? 0),
            modifiers: typeof msg.modifiers === "number" ? msg.modifiers : 0,
          }).catch(() => {});
          break;
        case "text":
          if (typeof msg.text === "string" && msg.text.length > 0) {
            void cdpCall(tab, "Input.insertText", { text: msg.text }).catch(() => {});
          }
          break;
        case "key": {
          const action = String(msg.action ?? msg.event ?? "down");
          const isUp = action === "up" || action === "keyup";
          void cdpCall(tab, "Input.dispatchKeyEvent", {
            type: isUp ? "keyUp" : "keyDown",
            key: String(msg.key ?? ""),
            code: typeof msg.code === "string" ? msg.code : undefined,
            windowsVirtualKeyCode: typeof msg.keyCode === "number" ? msg.keyCode : undefined,
            nativeVirtualKeyCode: typeof msg.keyCode === "number" ? msg.keyCode : undefined,
            modifiers: typeof msg.modifiers === "number" ? msg.modifiers : 0,
            text: !isUp && typeof msg.text === "string" ? msg.text : undefined,
          }).catch(() => {});
          break;
        }
        case "probe":
          sendJson({ type: "probe", x: Number(msg.x ?? 1), y: Number(msg.y ?? 1) });
          break;
      }
    });

    ws.on("close", () => {
      alive = false;
      tab.viewers.delete(ws);
      if (tab.controller === ws) tab.controller = null;
    });
  }

  function stop() {
    for (const tab of tabs.values()) {
      try { tab.cdpWs?.close(); } catch {}
    }
    tabs.clear();
    if (browserProc && !browserProc.killed) {
      try { browserProc.kill(); } catch {}
    }
    browserProc = null;
    cdpPort = null;
  }

  return { serverEpoch, open, close, list, subscribe, handleStreamWs, stop };
}
