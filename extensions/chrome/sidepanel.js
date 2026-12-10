const statusBadge = document.getElementById("statusBadge");
const togglePairBtn = document.getElementById("togglePairBtn");
const pairSection = document.getElementById("pairSection");
const gatewayUrlInput = document.getElementById("gatewayUrl");
const tokenInput = document.getElementById("token");
const savePairBtn = document.getElementById("savePairBtn");
const approvalsSection = document.getElementById("approvalsSection");
const tabTitle = document.getElementById("tabTitle");
const tabUrl = document.getElementById("tabUrl");
const includeTab = document.getElementById("includeTab");
const botSelect = document.getElementById("botSelect");
const promptInput = document.getElementById("promptInput");
const sendStatus = document.getElementById("sendStatus");
const sendBtn = document.getElementById("sendBtn");

let currentTab = null;

function renderApprovals(approvals) {
  approvalsSection.innerHTML = "";
  if (!approvals?.length) {
    approvalsSection.classList.add("hidden");
    return;
  }
  approvalsSection.classList.remove("hidden");
  for (const item of approvals) {
    const card = document.createElement("div");
    card.className = "card approval";
    const title = document.createElement("strong");
    title.textContent = `Allow access to ${item.origin}?`;
    const meta = document.createElement("div");
    meta.className = "muted small";
    meta.textContent = `Action: ${item.action}`;
    const actions = document.createElement("div");
    actions.className = "row";
    for (const [decision, label, cls] of [
      ["once", "Allow once", ""],
      ["allow", "Always allow", "primary"],
      ["deny", "Block", "ghost"],
    ]) {
      const btn = document.createElement("button");
      if (cls) btn.className = cls;
      btn.textContent = label;
      btn.onclick = () => chrome.runtime.sendMessage({ type: "sidepanel.approval", id: item.id, decision });
      actions.appendChild(btn);
    }
    card.append(title, meta, actions);
    approvalsSection.appendChild(card);
  }
}

async function refreshBots() {
  const res = await chrome.runtime.sendMessage({ type: "sidepanel.rpc", method: "bots.list" });
  if (!res?.ok) return;
  const prev = botSelect.value;
  botSelect.innerHTML = "";
  for (const bot of res.result?.bots || []) {
    const opt = document.createElement("option");
    opt.value = bot.slug;
    opt.textContent = bot.label ? `${bot.name} (${bot.label})` : bot.name;
    botSelect.appendChild(opt);
  }
  if (prev) botSelect.value = prev;
}

async function syncState() {
  const state = await chrome.runtime.sendMessage({ type: "sidepanel.getState" });
  if (!state) return;
  gatewayUrlInput.value = state.gatewayUrl || "http://127.0.0.1:3780";
  if (!state.configured) pairSection.classList.remove("hidden");
  statusBadge.textContent = state.connected ? "Connected" : "Disconnected";
  statusBadge.classList.toggle("ok", Boolean(state.connected));
  currentTab = state.activeTab || null;
  tabTitle.textContent = currentTab?.title || "No active tab";
  tabUrl.textContent = currentTab?.url || "";
  renderApprovals(state.approvals || []);
  if (state.connected) await refreshBots();
}

togglePairBtn.onclick = () => pairSection.classList.toggle("hidden");

savePairBtn.onclick = async () => {
  await chrome.runtime.sendMessage({
    type: "sidepanel.saveConfig",
    gatewayUrl: gatewayUrlInput.value.trim() || "http://127.0.0.1:3780",
    token: tokenInput.value.trim(),
  });
  pairSection.classList.add("hidden");
  setTimeout(() => { void syncState(); }, 400);
};

sendBtn.onclick = async () => {
  const text = promptInput.value.trim();
  const botSlug = botSelect.value;
  if (!botSlug || !text) return;
  sendBtn.disabled = true;
  sendStatus.textContent = "Sending…";
  const prefix = includeTab.checked && currentTab?.url
    ? `[Chrome tab: ${currentTab.title || currentTab.url} (${currentTab.url})]\n`
    : "";
  const res = await chrome.runtime.sendMessage({
    type: "sidepanel.rpc",
    method: "chat.send",
    params: { botSlug, text: prefix + text },
  });
  sendBtn.disabled = false;
  if (res?.ok) {
    promptInput.value = "";
    sendStatus.textContent = "Sent to Bot";
  } else {
    sendStatus.textContent = res?.error || "Failed to send";
  }
};

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "threebot.state") {
    statusBadge.textContent = msg.connected ? "Connected" : "Disconnected";
    statusBadge.classList.toggle("ok", Boolean(msg.connected));
    renderApprovals(msg.approvals || []);
    if (msg.connected) void refreshBots();
  }
});

void syncState();
