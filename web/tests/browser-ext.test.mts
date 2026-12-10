import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";
import { buildOnce, domWindow, entryChunk } from "./support.mts";
import { extractHttpOrigin, isValidNavigableUrl } from "../../shared/browser-ext.mts";

const channels: MessageChannel[] = [];
globalThis.MessageChannel = class extends MessageChannel {
  constructor() { super(); channels.push(this); }
};
const window = domWindow(new Window({ url: "http://browser-ext.test" }));
for (const key of ["window", "document", "navigator", "localStorage", "HTMLElement", "Event", "ResizeObserver"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
}
(globalThis as any).IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
(globalThis as any).requestAnimationFrame = () => 1;
(globalThis as any).cancelAnimationFrame = () => {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.fetch = async (url: any, init?: any) => {
  if (String(url) === "/api/browser-ext/status") {
    return new Response(JSON.stringify({ connected: true, clientCount: 1, tabs: [], tokens: [], permissions: [], pending: [] }), { status: 200 });
  }
  if (String(url) === "/api/browser-ext/tokens" && init?.method === "POST") {
    return new Response(JSON.stringify({ id: "t1", label: "Work", token: "tb_ext_demo", createdAt: "2026-12-09T00:00:00Z", lastUsedAt: null }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
};

const src = fileURLToPath(new URL("../src/", import.meta.url));
const bundle = await buildOnce({
  configFile: false,
  logLevel: "silent",
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [{
    name: "browser-ext-ui-test",
    resolveId: (id) => (id.endsWith("virtual:browser-ext-ui") ? "\0browser-ext-ui" : undefined),
    load: (id) =>
      id === "\0browser-ext-ui"
        ? `
          export { createElement, act } from "react";
          export { createRoot } from "react-dom/client";
          export { ComputerOverlay } from ${JSON.stringify(join(src, "components/ComputerOverlay.tsx"))};
          export { browserExtApi } from ${JSON.stringify(join(src, "lib/browserExt.ts"))};
          export { useApp } from ${JSON.stringify(join(src, "store.ts"))};
        `
        : undefined,
  }],
  ssr: { noExternal: true },
  build: { ssr: "virtual:browser-ext-ui", write: false },
});

const directory = await mkdtemp(join(tmpdir(), "browser-ext-ui-test-"));
const file = join(directory, "bundle.mjs");
await writeFile(file, entryChunk(bundle).code);
const { createElement: h, act, createRoot, ComputerOverlay, browserExtApi, useApp } = await import(pathToFileURL(file).href);

after(async () => {
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  await window.happyDOM.close();
  await rm(directory, { recursive: true, force: true });
});

test("shared browser extension URL and origin helpers validate safely", () => {
  assert.equal(extractHttpOrigin("https://GitHub.com:8443/orgs/threebot"), "https://github.com:8443");
  assert.equal(extractHttpOrigin("http://localhost:3000/chat"), "http://localhost:3000");
  assert.equal(extractHttpOrigin("chrome://settings"), null);
  assert.equal(extractHttpOrigin("javascript:alert(1)"), null);

  assert.equal(isValidNavigableUrl("https://example.com/docs"), true);
  assert.equal(isValidNavigableUrl("file:///etc/passwd"), false);
  assert.equal(isValidNavigableUrl("chrome://extensions"), false);
});

test("browserExtApi calls status and token creation endpoints", async () => {
  const status = await browserExtApi.status();
  assert.equal(status.connected, true);
  const created = await browserExtApi.createToken("Work");
  assert.equal(created.token, "tb_ext_demo");
});

test("ComputerOverlay renders Browser Inspector toggle and drawer", async () => {
  const root = createRoot(document.body);
  try {
    await act(async () => {
      useApp.setState({
        selected: "alpha",
        selectedThreadId: "thread-alpha",
        bots: {
          alpha: {
            slug: "alpha",
            name: "Alpha Bot",
            label: "Helper",
            shape: "sphere",
            color: "teal",
            section: null,
            pinned: false,
            hidden: false,
            primary: false,
            creator: false,
            notifications: true,
            adopted: false,
            environmentId: "local",
            projectId: "proj-alpha",
            mainThreadId: "thread-alpha",
            model: null,
            workspaceRoot: "/tmp/alpha",
            dataDir: "/tmp/alpha",
            createdAt: "2026-12-09T00:00:00Z",
          },
        },
      });
      root.render(h(ComputerOverlay, { slug: "alpha" }));
    });

    const toggleBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Toggle browser inspector"]');
    assert.ok(toggleBtn, "Browser inspector toggle button should render");
    assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
    assert.equal(document.querySelector('aside[aria-label="Browser inspector"]'), null);

    await act(async () => {
      toggleBtn.click();
    });

    assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");
    const aside = document.querySelector('aside[aria-label="Browser inspector"]');
    assert.ok(aside, "Browser inspector drawer should open on click");
    assert.match(aside.textContent ?? "", /Browser Inspector/);
    assert.match(aside.textContent ?? "", /Activity log/);
  } finally {
    await act(async () => root.unmount());
  }
});
