import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildOnce, entryChunk } from "./support.mts";
import {
  filterMarketplaceItems,
  scopeLabel,
  validMarketplaceId,
  validMarketplaceScope,
  type MarketplaceCatalogItem,
} from "../../shared/marketplace.mts";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const bundle = await buildOnce({
  configFile: false,
  logLevel: "silent",
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [{
    name: "marketplace-nav-test",
    resolveId: (id) => (id.endsWith("virtual:mkt-nav") ? "\0mkt-nav" : undefined),
    load: (id) =>
      id === "\0mkt-nav"
        ? `export { navigationFor, navigationUrl, readNavigation, restoreNavigation } from ${JSON.stringify(join(src, "lib/navigation.ts"))};`
        : undefined,
  }],
  ssr: { noExternal: true },
  build: { ssr: "virtual:mkt-nav", write: false },
});

const directory = await mkdtemp(join(tmpdir(), "mkt-nav-test-"));
const file = join(directory, "nav.mjs");
await writeFile(file, entryChunk(bundle).code);
const { navigationFor, navigationUrl, readNavigation, restoreNavigation } = await import(pathToFileURL(file).href);

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

const SAMPLE: MarketplaceCatalogItem[] = [
  {
    id: "github",
    kind: "plugin",
    name: "GitHub",
    version: "1.0.0",
    publisher: "GitHub",
    summary: "Repos and pull requests",
    categories: ["coding"],
    tags: ["git", "prs"],
    icon: "github",
    installs: [{
      id: "github",
      scope: "global",
      kind: "plugin",
      version: "1.0.0",
      enabled: true,
      config: {},
      secretKeys: [],
      installedAt: "2026-12-09T00:00:00Z",
      updatedAt: "2026-12-09T00:00:00Z",
    }],
  },
  {
    id: "browser-qa",
    kind: "skill",
    name: "Browser QA",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Check web flows",
    categories: ["automation"],
    tags: ["browser", "qa"],
    icon: "monitor-check",
    installs: [],
  },
];

test("marketplace filtering and validation helpers", () => {
  assert.equal(validMarketplaceId("github-mcp"), true);
  assert.equal(validMarketplaceId("../bad"), false);
  assert.equal(validMarketplaceScope("global"), true);
  assert.equal(validMarketplaceScope("bot:alpha"), true);
  assert.equal(validMarketplaceScope("bot:../bad"), false);
  assert.equal(scopeLabel("global"), "All Bots (Global)");
  assert.equal(scopeLabel("bot:alpha", { alpha: "Alpha Bot" }), "Bot: Alpha Bot");

  assert.equal(filterMarketplaceItems(SAMPLE, { kind: "plugin" }).length, 1);
  assert.equal(filterMarketplaceItems(SAMPLE, { category: "automation" }).length, 1);
  assert.equal(filterMarketplaceItems(SAMPLE, { installedOnly: true }).length, 1);
  assert.equal(filterMarketplaceItems(SAMPLE, { q: "repos" }).length, 1);
});

test("navigation handles marketplace page cleanly", () => {
  const nav = navigationFor({
    selected: "alpha",
    selectedThreadId: null,
    exchangeBotSlug: null,
    detailsOpen: false,
    dialog: null,
    page: "marketplace",
  }, false);
  assert.deepEqual(nav, { view: "marketplace" });
  assert.equal(navigationUrl(nav, "/"), "/?page=marketplace");
  assert.deepEqual(readNavigation({ view: "marketplace" }), { view: "marketplace" });
  assert.equal(restoreNavigation(nav, {}).page, "marketplace");
});
