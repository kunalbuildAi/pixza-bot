import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";
import { buildOnce, domWindow, entryChunk } from "./support.mts";
import { modelTargetKey, normalizeFailoverPolicy } from "../../shared/phase3.mts";

const channels: MessageChannel[] = [];
globalThis.MessageChannel = class extends MessageChannel {
  constructor() { super(); channels.push(this); }
};
const window = domWindow(new Window({ url: "http://phase3.test" }));
for (const key of ["window", "document", "navigator", "localStorage", "HTMLElement", "Event", "ResizeObserver"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let savedPolicy: any = {
  enabled: true,
  chain: [{ provider: "anthropic", modelId: "claude-sonnet-4" }],
  retryOn: ["rate_limit", "quota"],
  cooldownMs: 300_000,
  maxSwitchesPerTurn: 2,
};
let waStatus: any = {
  linked: false,
  connecting: false,
  driverReady: true,
  mode: "dedicated",
  defaultBotSlug: "alpha",
  phoneNumber: null,
  qrCode: null,
  pairingCode: null,
  lastError: null,
  allowlist: [],
  pending: [
    {
      senderId: "15550001111@s.whatsapp.net",
      displayName: "Alex",
      code: "654321",
      lastMessage: "Need help",
      requestedAt: "2026-12-09T00:00:00Z",
    },
  ],
};
const approvedCalls: any[] = [];
let queueItems: any[] = [
  {
    id: "tq_1",
    botSlug: "alpha",
    roomId: null,
    prompt: "Audit repo",
    priority: 0,
    position: 1,
    status: "queued",
    error: null,
    createdAt: "2026-12-09T00:00:00Z",
    startedAt: null,
    finishedAt: null,
  },
];

globalThis.fetch = async (url: any, init?: any) => {
  const path = String(url);
  if (path === "/api/failover" && (!init?.method || init.method === "GET")) {
    return Response.json({ policy: savedPolicy, cooldowns: [], recent: [] });
  }
  if (path === "/api/failover" && init?.method === "PUT") {
    savedPolicy = JSON.parse(init.body).policy;
    return Response.json({ policy: savedPolicy });
  }
  if (path === "/api/channels/whatsapp/status") {
    return Response.json(waStatus);
  }
  if (path === "/api/channels/whatsapp/approve") {
    approvedCalls.push(JSON.parse(init.body));
    waStatus = { ...waStatus, pending: [], allowlist: [{ senderId: "15550001111@s.whatsapp.net", botSlug: "alpha", approvedAt: "2026-12-09T00:01:00Z" }] };
    return Response.json({ approved: true });
  }
  if (path === "/api/queue" && (!init?.method || init.method === "GET")) {
    return Response.json({ items: queueItems });
  }
  if (path === "/api/queue/tq_1/pause") {
    queueItems = queueItems.map((i) => (i.id === "tq_1" ? { ...i, status: "paused" } : i));
    return Response.json({ item: queueItems[0] });
  }
  return new Response("{}", { status: 404 });
};

const src = fileURLToPath(new URL("../src/", import.meta.url));
const bundle = await buildOnce({
  configFile: false,
  logLevel: "silent",
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [{
    name: "phase3-ui-test",
    resolveId: (id) => (id.endsWith("virtual:phase3-ui") ? "\0phase3-ui" : undefined),
    load: (id) =>
      id === "\0phase3-ui"
        ? `
          export { createElement, act } from "react";
          export { createRoot } from "react-dom/client";
          export { FailoverChainSettings, ChannelsPane } from ${JSON.stringify(join(src, "components/Phase3Settings.tsx"))};
          export { WorkPage } from ${JSON.stringify(join(src, "components/Work.tsx"))};
          export { WorkRows } from ${JSON.stringify(join(src, "components/useWorkOverview.ts"))};
          export { useApp } from ${JSON.stringify(join(src, "store.ts"))};
        `
        : undefined,
  }],
  ssr: { noExternal: true },
  build: { ssr: "virtual:phase3-ui", write: false },
});

const directory = await mkdtemp(join(tmpdir(), "phase3-ui-test-"));
const file = join(directory, "bundle.mjs");
await writeFile(file, entryChunk(bundle).code);
const { createElement: h, act, createRoot, FailoverChainSettings, ChannelsPane, WorkPage, WorkRows, useApp } = await import(pathToFileURL(file).href);

after(async () => {
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  await window.happyDOM.close();
  await rm(directory, { recursive: true, force: true });
});

const flush = () => new Promise((r) => setTimeout(r, 20));

test("shared phase3 normalizes failover policy safely", () => {
  const normalized = normalizeFailoverPolicy({
    enabled: true,
    chain: [
      { provider: "openai", modelId: "gpt-5" },
      { provider: "openai", modelId: "gpt-5" },
    ],
    retryOn: ["rate_limit", "unknown"],
    maxSwitchesPerTurn: 99,
  });
  assert.equal(normalized.chain.length, 1);
  assert.equal(modelTargetKey(normalized.chain[0]), "openai:gpt-5");
  assert.deepEqual(normalized.retryOn, ["rate_limit"]);
  assert.equal(normalized.maxSwitchesPerTurn, 2);
});

test("FailoverChainSettings renders fallback chain and toggles triggers", async () => {
  const root = createRoot(document.body);
  try {
    await act(async () => {
      useApp.setState({ providers: [{ instanceId: "google", driver: "gemini", displayName: "Google", enabled: true, status: "ready", models: [{ slug: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }] }] as any });
      root.render(h(FailoverChainSettings));
      await flush();
    });
    assert.match(document.body.textContent ?? "", /1\. anthropic\/claude-sonnet-4/);
    const addBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Add fallback"));
    assert.ok(addBtn);
    await act(async () => { addBtn.click(); await flush(); });
    assert.equal(savedPolicy.chain.length, 2);
  } finally {
    await act(async () => root.unmount());
  }
});

test("ChannelsPane renders pending WhatsApp sender approval and approves it", async () => {
  const root = createRoot(document.body);
  try {
    await act(async () => {
      useApp.setState({ bots: { alpha: { slug: "alpha", name: "Alpha Bot", hidden: false } as any } });
      root.render(h(ChannelsPane));
      await flush();
    });
    assert.match(document.body.textContent ?? "", /Alex · Code 654321/);
    const approveBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Approve");
    assert.ok(approveBtn);
    await act(async () => { approveBtn.click(); await flush(); });
    assert.deepEqual(approvedCalls, [{ senderId: "15550001111@s.whatsapp.net", code: "654321", botSlug: "alpha" }]);
  } finally {
    await act(async () => root.unmount());
  }
});

test("WorkPage renders TaskQueuePanel and pauses queued items", async () => {
  const root = createRoot(document.body);
  try {
    await act(async () => {
      useApp.setState({ bots: { alpha: { slug: "alpha", name: "Alpha Bot", hidden: false } as any }, settings: { beta: { projects: false } } as any });
      root.render(h(WorkRows.Provider, { value: [] }, h(WorkPage, {})));
      await flush();
    });
    assert.match(document.body.textContent ?? "", /Task Queue \(1\)/);
    assert.match(document.body.textContent ?? "", /Audit repo/);
    const pauseBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Pause task"]');
    assert.ok(pauseBtn);
    await act(async () => { pauseBtn.click(); await flush(); });
    assert.match(document.body.textContent ?? "", /paused/);
  } finally {
    await act(async () => root.unmount());
  }
});
