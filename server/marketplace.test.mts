import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createDatabase } from "./db.mts";
import type { Bot } from "./main-bot.mts";
import type { McpServerInput } from "./mcp-servers.mts";
import { createMarketplace } from "./marketplace.mts";
import { createMarketplaceRoutes } from "./routes/marketplace.mts";

function makeBot(dir: string, slug: string, name: string): Bot {
  return {
    slug,
    name,
    label: "Tester",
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
    projectId: `proj-${slug}`,
    mainThreadId: `thread-${slug}`,
    model: null,
    workspaceRoot: path.join(dir, "bots", slug),
    dataDir: path.join(dir, "bots", slug),
    createdAt: "2026-12-09T00:00:00.000Z",
  };
}

test("marketplace installs agents, plugins (redacting secrets), skills, and custom items safely", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "threebot-mkt-"));
  const appDir = path.join(dir, "app");
  const db = createDatabase(path.join(appDir, "threebot.db"));
  t.after(() => {
    try { db.close(); } catch {}
    rmSync(dir, { recursive: true, force: true });
  });

  const bots = new Map<string, Bot>();
  const savedMcp: Array<{ scope: string; name: string; input: McpServerInput | null }> = [];
  const audits: string[] = [];

  const marketplace = createMarketplace({
    db,
    appDir,
    getBot: async (slug) => bots.get(slug) ?? null,
    listBots: async () => [...bots.values()],
    createBot: async (input) => {
      const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const bot = makeBot(dir, slug, input.name);
      bots.set(slug, bot);
      return bot;
    },
    mcp: {
      save: async (name, input) => {
        savedMcp.push({ scope: "global", name, input });
        return { supported: true, servers: {} } as any;
      },
      saveProject: async (projectId, name, input) => {
        savedMcp.push({ scope: projectId, name, input });
        return { supported: true, servers: {} } as any;
      },
    },
    recordAudit: (entry) => audits.push(entry.action),
  });

  const initial = await marketplace.list();
  assert.ok(initial.items.length >= 20);
  assert.equal(initial.counts.installed, 0);

  // 1. Install an Agent template -> creates Bot + bundled skill
  const agentRes = await marketplace.install("code-reviewer", { botName: "Reviewer One" });
  assert.equal(agentRes.createdBot?.slug, "reviewer-one");
  const skillFile = path.join(dir, "bots", "reviewer-one", ".agents", "skills", "pr-audit", "SKILL.md");
  assert.equal(existsSync(skillFile), true);
  assert.match(readFileSync(skillFile, "utf8"), /PR Security & Quality Audit/);

  // 2. Install a Plugin with secret -> secret forwarded to MCP, never stored in SQLite config_json
  await assert.rejects(() => marketplace.install("github", { scope: "global", secrets: {} }), /Personal Access Token is required/);
  const pluginRes = await marketplace.install("github", {
    scope: "global",
    secrets: { token: "ghp_supersecret12345" },
  });
  assert.equal(pluginRes.install.secretKeys.includes("token"), true);
  assert.deepEqual(pluginRes.install.config, {});
  assert.deepEqual(savedMcp.at(-1), {
    scope: "global",
    name: "github",
    input: {
      enabled: true,
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: { secret: "ghp_supersecret12345" } },
    },
  });
  const rawDbRow = db.raw.prepare("SELECT config_json FROM marketplace_installs WHERE id = 'github'").get() as { config_json: string };
  assert.equal(rawDbRow.config_json.includes("ghp_supersecret12345"), false);

  // Toggle plugin disabled and uninstall
  const disabled = await marketplace.update("github", "global", { enabled: false });
  assert.equal(disabled.install.enabled, false);
  assert.deepEqual(savedMcp.at(-1)?.input, { enabled: false });

  const uninstalled = await marketplace.uninstall("github", "global");
  assert.equal(uninstalled.removed, true);
  assert.equal(savedMcp.at(-1)?.input, null);

  // 3. Install and uninstall a per-bot skill
  await marketplace.install("browser-qa", { scope: "bot:reviewer-one" });
  const qaFile = path.join(dir, "bots", "reviewer-one", ".claude", "skills", "browser-qa", "SKILL.md");
  assert.equal(existsSync(qaFile), true);
  await marketplace.uninstall("browser-qa", "bot:reviewer-one");
  assert.equal(existsSync(qaFile), false);

  // 4. Reject unsafe custom skill paths
  await assert.rejects(
    () =>
      marketplace.addCustomEntry({
        id: "evil-skill",
        kind: "skill",
        name: "Evil",
        skill: { name: "evil-skill", files: [{ path: "../outside.txt", content: "bad" }] },
      }),
    /Unsafe skill file path/,
  );

  // 5. Add and install a valid custom skill
  await marketplace.addCustomEntry({
    id: "custom-check",
    kind: "skill",
    name: "Custom Check",
    summary: "Verify workspace",
    skill: { name: "custom-check", files: [{ path: "SKILL.md", content: "# Custom Check\n" }] },
  });
  const listedCustom = await marketplace.list({ q: "custom-check" });
  assert.equal(listedCustom.items.length, 1);
  assert.equal(listedCustom.items[0].custom, true);
  assert.ok(audits.includes("marketplace.install"));
});

test("marketplace HTTP routes list, install, toggle, and uninstall items", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "threebot-mkt-http-"));
  const appDir = path.join(dir, "app");
  const db = createDatabase(path.join(appDir, "threebot.db"));
  t.after(() => {
    try { db.close(); } catch {}
    rmSync(dir, { recursive: true, force: true });
  });

  const marketplace = createMarketplace({
    db,
    appDir,
    getBot: async () => null,
    listBots: async () => [],
    createBot: async (input) => makeBot(dir, "b1", input.name),
    mcp: { save: async () => ({} as any), saveProject: async () => ({} as any) },
  });
  const emitted: string[] = [];
  const routes = createMarketplaceRoutes({
    marketplace,
    events: { emit: (event: string) => emitted.push(event) } as any,
    send: (res, status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    },
    readBody: async (req) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    },
    requireJson: () => {},
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    if (await routes.handle(req, res, url)) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const listRes = await fetch(`${origin}/api/marketplace?kind=plugin`);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json() as { items: Array<{ kind: string }> };
  assert.ok(listJson.items.length > 0 && listJson.items.every((i) => i.kind === "plugin"));

  const installRes = await fetch(`${origin}/api/marketplace/playwright/install`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope: "global" }),
  });
  assert.equal(installRes.status, 200);
  assert.ok(emitted.includes("marketplace") && emitted.includes("mcp"));

  const delRes = await fetch(`${origin}/api/marketplace/playwright?scope=global`, { method: "DELETE" });
  assert.equal(delRes.status, 200);
  assert.equal(((await delRes.json()) as { removed: boolean }).removed, true);
});
