// Background service worker: maintains Pixza Bot WS bridge, tab group badge, and side-panel messages.
let socket = null;
let reconnectTimer = null;
let pendingApprovals = [];
let botGroupId = null;

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

async function getConfig() {
  const stored = await chrome.storage.local.get(["gatewayUrl", "token"]);
  return {
    gatewayUrl: (stored.gatewayUrl || "http://127.0.0.1:3780").replace(/\/+$/, ""),
    token: stored.token || "",
  };
}

function wsUrlFrom(gatewayUrl, token) {
  const url = new URL(gatewayUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/api/browser-ext/ws";
  url.searchParams.set("token", token);
  return url.toString();
}

async function listFormattedTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs
    .filter((t) => typeof t.id === "number")
    .map((t) => ({
      tabId: t.id,
      windowId: t.windowId,
      url: t.url || "",
      title: t.title || "",
      active: Boolean(t.active),
      groupId: t.groupId,
    }));
}

async function pushTabs() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  try {
    const tabs = await listFormattedTabs();
    socket.send(JSON.stringify({ type: "tabs", tabs }));
  } catch { /* ignore */ }
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
  });
}

async function markTabInBotGroup(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const groupOpts = botGroupId !== null ? { groupId: botGroupId, tabIds: [tabId] } : { tabIds: [tabId] };
    const gid = await chrome.tabs.group(groupOpts);
    botGroupId = gid;
    await chrome.tabGroups.update(gid, { title: "Pixza Bot", color: "cyan" });
    return tab;
  } catch {
    return null;
  }
}

async function handleGatewayRpc(method, params) {
  if (method === "tabs.list") {
    return { tabs: await listFormattedTabs() };
  }
  if (method === "page.read") {
    const tabId = params.tabId ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
    if (typeof tabId !== "number") throw new Error("No active Chrome tab.");
    await markTabInBotGroup(tabId);
    await ensureContentScript(tabId);
    const res = await chrome.tabs.sendMessage(tabId, { type: "threebot.read_page" });
    if (!res?.ok) throw new Error(res?.error || "Failed to read Chrome tab.");
    return { tabId, ...res.result };
  }
  if (method === "page.act") {
    let tabId = params.tabId;
    if (typeof tabId !== "number") {
      tabId = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
    }
    if (params.action === "navigate") {
      if (typeof tabId === "number") {
        await chrome.tabs.update(tabId, { url: params.url });
      } else {
        const created = await chrome.tabs.create({ url: params.url });
        tabId = created.id;
      }
      if (typeof tabId === "number") await markTabInBotGroup(tabId);
      return { ok: true, tabId, url: params.url };
    }
    if (typeof tabId !== "number") throw new Error("No Chrome tab selected.");
    if (params.action === "back") { await chrome.tabs.goBack(tabId); return { ok: true, tabId }; }
    if (params.action === "forward") { await chrome.tabs.goForward(tabId); return { ok: true, tabId }; }
    if (params.action === "reload") { await chrome.tabs.reload(tabId); return { ok: true, tabId }; }

    await markTabInBotGroup(tabId);
    await ensureContentScript(tabId);
    const res = await chrome.tabs.sendMessage(tabId, { type: "threebot.act", payload: params });
    if (!res?.ok) throw new Error(res?.error || "Action failed.");
    return { tabId, ...res.result };
  }
  throw new Error(`Unknown RPC method: ${method}`);
}

const sidepanelWaiters = new Map();

async function connect() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  const { gatewayUrl, token } = await getConfig();
  if (!token) {
    if (socket) { try { socket.close(); } catch {} socket = null; }
    notifySidepanel();
    return;
  }
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;

  try {
    socket = new WebSocket(wsUrlFrom(gatewayUrl, token));
  } catch {
    scheduleReconnect();
    return;
  }

  socket.onopen = () => {
    void pushTabs();
    notifySidepanel();
  };

  socket.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(String(event.data)); } catch { return; }
    if (msg.type === "rpc") {
      void handleGatewayRpc(msg.method, msg.params || {})
        .then((result) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ type: "rpc.result", id: msg.id, ok: true, result })))
        .catch((err) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ type: "rpc.result", id: msg.id, ok: false, error: err?.message || String(err) })));
    } else if (msg.type === "approval.requested" && msg.approval) {
      pendingApprovals = [...pendingApprovals.filter((a) => a.id !== msg.approval.id), msg.approval];
      notifySidepanel();
    } else if (msg.type === "sidepanel.response" && sidepanelWaiters.has(msg.id)) {
      const waiter = sidepanelWaiters.get(msg.id);
      sidepanelWaiters.delete(msg.id);
      waiter(msg);
    }
  };

  socket.onclose = () => {
    socket = null;
    notifySidepanel();
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect();
  }, 3000);
}

function notifySidepanel() {
  chrome.runtime.sendMessage({
    type: "threebot.state",
    connected: socket?.readyState === WebSocket.OPEN,
    approvals: pendingApprovals,
  }).catch(() => {});
}

chrome.tabs.onUpdated.addListener(() => { void pushTabs(); });
chrome.tabs.onRemoved.addListener(() => { void pushTabs(); });
chrome.tabs.onActivated.addListener(() => { void pushTabs(); });

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "sidepanel.getState") {
    void (async () => {
      const cfg = await getConfig();
      const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      sendResponse({
        connected: socket?.readyState === WebSocket.OPEN,
        configured: Boolean(cfg.token),
        gatewayUrl: cfg.gatewayUrl,
        approvals: pendingApprovals,
        activeTab: activeTab ? { tabId: activeTab.id, title: activeTab.title, url: activeTab.url } : null,
      });
    })();
    return true;
  }
  if (message?.type === "sidepanel.saveConfig") {
    void (async () => {
      await chrome.storage.local.set({ gatewayUrl: message.gatewayUrl, token: message.token });
      if (socket) { try { socket.close(); } catch {} socket = null; }
      await connect();
      sendResponse({ ok: true });
    })();
    return true;
  }
  if (message?.type === "sidepanel.approval") {
    pendingApprovals = pendingApprovals.filter((a) => a.id !== message.id);
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "approval.resolve", id: message.id, decision: message.decision }));
    }
    notifySidepanel();
    sendResponse({ ok: true });
    return false;
  }
  if (message?.type === "sidepanel.rpc") {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      sendResponse({ ok: false, error: "Not connected to Pixza Bot gateway." });
      return false;
    }
    const id = crypto.randomUUID();
    const timer = setTimeout(() => {
      sidepanelWaiters.delete(id);
      sendResponse({ ok: false, error: "Gateway timed out." });
    }, 10000);
    sidepanelWaiters.set(id, (res) => {
      clearTimeout(timer);
      sendResponse(res);
    });
    socket.send(JSON.stringify({ type: "sidepanel.request", id, method: message.method, params: message.params || {} }));
    return true;
  }
  return false;
});

void connect();
