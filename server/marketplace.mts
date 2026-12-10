// Built-in Marketplace registry, install state (SQLite), skill writer, and MCP connector wiring.
import { promises as fs, existsSync } from "node:fs";
import path from "node:path";
import {
  filterMarketplaceItems,
  validMarketplaceId,
  validMarketplaceScope,
  type InstalledMarketplaceItem,
  type MarketplaceCatalogItem,
  type MarketplaceCategory,
  type MarketplaceEntry,
  type MarketplaceKind,
} from "../shared/marketplace.mts";
import { archivePath, excludedArchivePath } from "./bot-archive.mts";
import { isStrictlyWithin } from "./bot-skills.mts";
import type { AuditInput, ThreebotDb } from "./db.mts";
import type { Bot } from "./main-bot.mts";
import type { McpServerInput, McpServers, McpValueInput } from "./mcp-servers.mts";
import { BUILTIN_MARKETPLACE_CATALOG } from "./marketplace-catalog.mts";

const SKILL_TARGET_ROOTS = [".agents/skills", ".claude/skills"] as const;
const MAX_SKILL_FILES = 32;
const MAX_SKILL_FILE_BYTES = 128 * 1024;
const MAX_CUSTOM_ENTRIES = 200;

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

type DbInstallRow = {
  id: string;
  scope: string;
  kind: string;
  version: string;
  enabled: number;
  config_json: string;
  secret_keys_json: string;
  installed_at: string;
  updated_at: string;
};

function parseJsonRecord(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, String(v ?? "")]));
  } catch {
    return {};
  }
}

function parseJsonStringList(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function rowToInstall(row: DbInstallRow): InstalledMarketplaceItem {
  return {
    id: row.id,
    scope: row.scope,
    kind: row.kind as MarketplaceKind,
    version: row.version,
    enabled: row.enabled !== 0,
    config: parseJsonRecord(row.config_json),
    secretKeys: parseJsonStringList(row.secret_keys_json),
    installedAt: row.installed_at,
    updatedAt: row.updated_at,
  };
}

function validateSkillFiles(skillName: string, files: Array<{ path: string; content: string }>) {
  if (!validMarketplaceId(skillName)) throw httpError(400, "Invalid skill name.");
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_SKILL_FILES) {
    throw httpError(400, `Skill must include between 1 and ${MAX_SKILL_FILES} files.`);
  }
  const normalized: Array<{ path: string; content: string }> = [];
  for (const file of files) {
    const rel = archivePath(String(file?.path ?? ""));
    if (!rel || excludedArchivePath(rel)) throw httpError(400, `Unsafe skill file path: ${file?.path ?? ""}`);
    const content = String(file?.content ?? "");
    if (Buffer.byteLength(content, "utf8") > MAX_SKILL_FILE_BYTES) {
      throw httpError(400, `Skill file ${rel} exceeds ${MAX_SKILL_FILE_BYTES} bytes.`);
    }
    normalized.push({ path: rel, content });
  }
  if (!normalized.some((f) => f.path === "SKILL.md")) {
    throw httpError(400, "Skill must contain a top-level SKILL.md file.");
  }
  return normalized;
}

async function writeSkillToRoot(rootDir: string, skillName: string, files: Array<{ path: string; content: string }>) {
  await fs.mkdir(rootDir, { recursive: true });
  const canonicalRoot = await fs.realpath(rootDir);
  for (const relRoot of SKILL_TARGET_ROOTS) {
    const skillDir = path.join(canonicalRoot, ...relRoot.split("/"), skillName);
    await fs.mkdir(skillDir, { recursive: true });
    const canonicalSkillDir = await fs.realpath(skillDir);
    if (!isStrictlyWithin(canonicalRoot, canonicalSkillDir)) {
      throw httpError(400, "Skill target escaped workspace root.");
    }
    for (const file of files) {
      const dest = path.join(canonicalSkillDir, ...file.path.split("/"));
      await fs.mkdir(path.dirname(dest), { recursive: true });
      const canonicalParent = await fs.realpath(path.dirname(dest));
      if (!isStrictlyWithin(canonicalSkillDir, canonicalParent) && canonicalParent !== canonicalSkillDir) {
        throw httpError(400, "Skill file escaped skill directory.");
      }
      await fs.writeFile(dest, file.content, "utf8");
    }
  }
}

async function removeSkillFromRoot(rootDir: string, skillName: string) {
  if (!existsSync(rootDir)) return;
  const canonicalRoot = await fs.realpath(rootDir);
  for (const relRoot of SKILL_TARGET_ROOTS) {
    const skillDir = path.join(canonicalRoot, ...relRoot.split("/"), skillName);
    if (!existsSync(skillDir)) continue;
    const resolved = await fs.realpath(skillDir).catch(() => null);
    if (!resolved || !isStrictlyWithin(canonicalRoot, resolved)) continue;
    await fs.rm(skillDir, { recursive: true, force: true });
  }
}

export type MarketplaceCreateBot = (input: {
  name: string;
  label?: string;
  shape?: string;
  color?: string;
  instructions?: string;
}) => Promise<Bot>;

export type MarketplaceMcp = Pick<McpServers, "save" | "saveProject">;

export function createMarketplace({
  db,
  appDir,
  getBot,
  listBots,
  createBot,
  mcp,
  recordAudit,
}: {
  db: ThreebotDb;
  appDir: string;
  getBot: (slug: string) => Promise<Bot | null>;
  listBots: () => Promise<Bot[]>;
  createBot: MarketplaceCreateBot;
  mcp: MarketplaceMcp;
  recordAudit?: (entry: AuditInput) => void;
}) {
  const customFile = path.join(appDir, "marketplace-custom.json");

  async function readCustomEntries(): Promise<MarketplaceEntry[]> {
    try {
      const raw = JSON.parse(await fs.readFile(customFile, "utf8")) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.filter((item): item is MarketplaceEntry => Boolean(item && typeof item === "object" && validMarketplaceId(String((item as MarketplaceEntry).id ?? ""))))
        .map((item) => ({ ...item, custom: true }));
    } catch {
      return [];
    }
  }

  async function writeCustomEntries(entries: MarketplaceEntry[]) {
    await fs.mkdir(path.dirname(customFile), { recursive: true });
    const temp = `${customFile}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(entries, null, 2) + "\n", { mode: 0o600 });
    await fs.rename(temp, customFile);
  }

  async function allEntries(): Promise<MarketplaceEntry[]> {
    const custom = await readCustomEntries();
    const byId = new Map<string, MarketplaceEntry>();
    for (const item of BUILTIN_MARKETPLACE_CATALOG) byId.set(item.id, item);
    for (const item of custom) byId.set(item.id, { ...item, custom: true });
    return [...byId.values()];
  }

  function listInstalls(id?: string): InstalledMarketplaceItem[] {
    const rows = (id
      ? db.raw.prepare("SELECT * FROM marketplace_installs WHERE id = ? ORDER BY scope").all(id)
      : db.raw.prepare("SELECT * FROM marketplace_installs ORDER BY id, scope").all()) as DbInstallRow[];
    return rows.map(rowToInstall);
  }

  function upsertInstall(item: InstalledMarketplaceItem) {
    db.raw
      .prepare(
        `INSERT INTO marketplace_installs (id, scope, kind, version, enabled, config_json, secret_keys_json, installed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id, scope) DO UPDATE SET
           kind = excluded.kind,
           version = excluded.version,
           enabled = excluded.enabled,
           config_json = excluded.config_json,
           secret_keys_json = excluded.secret_keys_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        item.id,
        item.scope,
        item.kind,
        item.version,
        item.enabled ? 1 : 0,
        JSON.stringify(item.config),
        JSON.stringify(item.secretKeys),
        item.installedAt,
        item.updatedAt,
      );
  }

  function deleteInstall(id: string, scope: string) {
    db.raw.prepare("DELETE FROM marketplace_installs WHERE id = ? AND scope = ?").run(id, scope);
  }

  function getInstall(id: string, scope: string): InstalledMarketplaceItem | null {
    const row = db.raw
      .prepare("SELECT * FROM marketplace_installs WHERE id = ? AND scope = ?")
      .get(id, scope) as DbInstallRow | undefined;
    return row ? rowToInstall(row) : null;
  }

  async function list(filters: {
    kind?: MarketplaceKind | "all";
    category?: MarketplaceCategory | "all";
    q?: string;
    installedOnly?: boolean;
  } = {}): Promise<{ items: MarketplaceCatalogItem[]; counts: { total: number; installed: number } }> {
    const [entries, installs] = await Promise.all([allEntries(), Promise.resolve(listInstalls())]);
    const installsById = new Map<string, InstalledMarketplaceItem[]>();
    for (const install of installs) {
      const group = installsById.get(install.id) ?? [];
      group.push(install);
      installsById.set(install.id, group);
    }
    const merged: MarketplaceCatalogItem[] = entries.map((entry) => ({
      ...entry,
      installs: installsById.get(entry.id) ?? [],
    }));
    return {
      items: filterMarketplaceItems(merged, filters),
      counts: {
        total: merged.length,
        installed: merged.filter((item) => item.installs.length > 0).length,
      },
    };
  }

  async function get(id: string): Promise<MarketplaceCatalogItem | null> {
    if (!validMarketplaceId(id)) return null;
    const entries = await allEntries();
    const entry = entries.find((item) => item.id === id);
    if (!entry) return null;
    return { ...entry, installs: listInstalls(id) };
  }

  function buildMcpInput(
    entry: MarketplaceEntry,
    config: Record<string, string>,
    secrets: Record<string, string>,
    existing: InstalledMarketplaceItem | null,
    enabled: boolean,
  ): { input: McpServerInput; cleanConfig: Record<string, string>; secretKeys: string[] } {
    const spec = entry.plugin;
    if (!spec) throw httpError(400, "Marketplace entry is not a plugin.");
    const cleanConfig: Record<string, string> = {};
    const secretKeys = new Set<string>(existing?.secretKeys ?? []);
    const mappedValues: Record<string, McpValueInput> = {};

    for (const field of spec.fields) {
      if (field.secret) {
        const provided = typeof secrets[field.key] === "string" ? secrets[field.key] : "";
        if (provided) {
          secretKeys.add(field.key);
          mappedValues[field.key] = { secret: provided };
        } else if (secretKeys.has(field.key)) {
          mappedValues[field.key] = { stored: true };
        } else if (field.required) {
          throw httpError(400, `${field.label} is required.`);
        }
      } else {
        const raw = typeof config[field.key] === "string"
          ? config[field.key].trim()
          : existing?.config[field.key] ?? field.defaultValue ?? "";
        if (field.required && !raw) throw httpError(400, `${field.label} is required.`);
        if (raw) {
          cleanConfig[field.key] = raw;
          mappedValues[field.key] = raw;
        }
      }
    }

    if (spec.transport === "stdio") {
      if (!spec.command) throw httpError(400, "Plugin command is missing.");
      const env: Record<string, McpValueInput> = {};
      for (const [fieldKey, envName] of Object.entries(spec.envMap ?? {})) {
        if (mappedValues[fieldKey] !== undefined) env[envName] = mappedValues[fieldKey];
      }
      return {
        input: { enabled, command: spec.command, args: [...(spec.args ?? [])], ...(Object.keys(env).length ? { env } : {}) },
        cleanConfig,
        secretKeys: [...secretKeys],
      };
    }

    if (!spec.url) throw httpError(400, "Plugin URL is missing.");
    const headers: Record<string, McpValueInput> = {};
    for (const [fieldKey, headerName] of Object.entries(spec.headerMap ?? {})) {
      if (mappedValues[fieldKey] !== undefined) headers[headerName] = mappedValues[fieldKey];
    }
    return {
      input: { enabled, url: spec.url, ...(Object.keys(headers).length ? { headers } : {}) },
      cleanConfig,
      secretKeys: [...secretKeys],
    };
  }

  async function resolveSkillTargets(scope: string): Promise<string[]> {
    if (scope === "global") {
      const bots = await listBots();
      return [appDir, ...bots.filter((b) => Boolean(b.workspaceRoot)).map((b) => b.workspaceRoot)];
    }
    const slug = scope.slice(4);
    const bot = await getBot(slug);
    if (!bot) throw httpError(404, `Bot "${slug}" was not found.`);
    return [bot.workspaceRoot];
  }

  async function install(
    id: string,
    opts: {
      scope?: string;
      config?: Record<string, unknown>;
      secrets?: Record<string, unknown>;
      botName?: string;
    } = {},
  ): Promise<{ item: MarketplaceCatalogItem; install: InstalledMarketplaceItem; createdBot?: Bot }> {
    const entry = (await allEntries()).find((e) => e.id === id);
    if (!entry) throw httpError(404, "Marketplace item not found.");

    const now = new Date().toISOString();
    const rawConfig = Object.fromEntries(
      Object.entries(opts.config ?? {}).map(([k, v]) => [k, typeof v === "string" ? v : String(v ?? "")]),
    );
    const rawSecrets = Object.fromEntries(
      Object.entries(opts.secrets ?? {}).filter(([, v]) => typeof v === "string" && v.length > 0).map(([k, v]) => [k, String(v)]),
    );

    if (entry.kind === "agent") {
      const tpl = entry.agentTemplate;
      if (!tpl) throw httpError(400, "Agent template is incomplete.");
      const requestedName = typeof opts.botName === "string" && opts.botName.trim() ? opts.botName.trim() : entry.name;
      const createdBot = await createBot({
        name: requestedName,
        label: tpl.role,
        shape: tpl.shape,
        color: tpl.color,
        instructions: tpl.instructions,
      });
      const botScope = `bot:${createdBot.slug}`;
      for (const skillId of tpl.skills ?? []) {
        const skillEntry = (await allEntries()).find((e) => e.id === skillId && e.kind === "skill");
        if (skillEntry?.skill) {
          const files = validateSkillFiles(skillEntry.skill.name, skillEntry.skill.files);
          await writeSkillToRoot(createdBot.workspaceRoot, skillEntry.skill.name, files);
          upsertInstall({
            id: skillEntry.id,
            scope: botScope,
            kind: "skill",
            version: skillEntry.version,
            enabled: true,
            config: {},
            secretKeys: [],
            installedAt: now,
            updatedAt: now,
          });
        }
      }
      const record: InstalledMarketplaceItem = {
        id: entry.id,
        scope: botScope,
        kind: "agent",
        version: entry.version,
        enabled: true,
        config: { botSlug: createdBot.slug, botName: createdBot.name },
        secretKeys: [],
        installedAt: now,
        updatedAt: now,
      };
      upsertInstall(record);
      recordAudit?.({ action: "marketplace.install", target: `${entry.id}@${botScope}`, botSlug: createdBot.slug, status: "ok" });
      return { item: (await get(id))!, install: record, createdBot };
    }

    const scope = opts.scope ?? "global";
    if (!validMarketplaceScope(scope)) throw httpError(400, "Invalid install scope. Use 'global' or 'bot:<slug>'.");

    if (entry.kind === "plugin") {
      const existing = getInstall(id, scope);
      const { input, cleanConfig, secretKeys } = buildMcpInput(entry, rawConfig, rawSecrets, existing, true);
      const serverName = entry.plugin!.serverName;
      if (scope === "global") {
        await mcp.save(serverName, input);
      } else {
        const bot = await getBot(scope.slice(4));
        if (!bot) throw httpError(404, "Bot not found.");
        if (!bot.projectId) throw httpError(400, "This Bot does not have a T3 project yet. Open its chat first.");
        await mcp.saveProject(bot.projectId, serverName, input);
      }
      const record: InstalledMarketplaceItem = {
        id: entry.id,
        scope,
        kind: "plugin",
        version: entry.version,
        enabled: true,
        config: cleanConfig,
        secretKeys,
        installedAt: existing?.installedAt ?? now,
        updatedAt: now,
      };
      upsertInstall(record);
      recordAudit?.({
        action: "marketplace.install",
        target: `${entry.id}@${scope}`,
        botSlug: scope.startsWith("bot:") ? scope.slice(4) : null,
        status: "ok",
      });
      return { item: (await get(id))!, install: record };
    }

    // Skill install
    if (!entry.skill) throw httpError(400, "Skill definition is missing.");
    const files = validateSkillFiles(entry.skill.name, entry.skill.files);
    const targets = await resolveSkillTargets(scope);
    for (const rootDir of targets) {
      await writeSkillToRoot(rootDir, entry.skill.name, files);
    }
    const existing = getInstall(id, scope);
    const record: InstalledMarketplaceItem = {
      id: entry.id,
      scope,
      kind: "skill",
      version: entry.version,
      enabled: true,
      config: {},
      secretKeys: [],
      installedAt: existing?.installedAt ?? now,
      updatedAt: now,
    };
    upsertInstall(record);
    recordAudit?.({
      action: "marketplace.install",
      target: `${entry.id}@${scope}`,
      botSlug: scope.startsWith("bot:") ? scope.slice(4) : null,
      status: "ok",
    });
    return { item: (await get(id))!, install: record };
  }

  async function update(
    id: string,
    scope: string,
    patch: { enabled?: boolean; config?: Record<string, unknown>; secrets?: Record<string, unknown> },
  ): Promise<{ item: MarketplaceCatalogItem; install: InstalledMarketplaceItem }> {
    if (!validMarketplaceId(id) || !validMarketplaceScope(scope)) throw httpError(400, "Invalid marketplace item or scope.");
    const existing = getInstall(id, scope);
    if (!existing) throw httpError(404, "Marketplace item is not installed for this scope.");
    const entry = (await allEntries()).find((e) => e.id === id);
    if (!entry) throw httpError(404, "Marketplace item not found.");

    const nextEnabled = patch.enabled ?? existing.enabled;
    const now = new Date().toISOString();

    if (entry.kind === "plugin" && entry.plugin) {
      const nextConfig = patch.config
        ? Object.fromEntries(Object.entries(patch.config).map(([k, v]) => [k, String(v ?? "")]))
        : existing.config;
      const nextSecrets = patch.secrets
        ? Object.fromEntries(Object.entries(patch.secrets).filter(([, v]) => typeof v === "string" && v.length > 0).map(([k, v]) => [k, String(v)]))
        : {};
      const hasConfigChange = patch.config !== undefined || Object.keys(nextSecrets).length > 0;
      const built = hasConfigChange
        ? buildMcpInput(entry, nextConfig, nextSecrets, existing, nextEnabled)
        : null;
      const serverName = entry.plugin.serverName;

      if (scope === "global") {
        await mcp.save(serverName, built ? built.input : { enabled: nextEnabled });
      } else {
        const bot = await getBot(scope.slice(4));
        if (!bot?.projectId) throw httpError(404, "Bot project not found.");
        await mcp.saveProject(bot.projectId, serverName, built ? built.input : { enabled: nextEnabled });
      }

      const updated: InstalledMarketplaceItem = {
        ...existing,
        enabled: nextEnabled,
        config: built ? built.cleanConfig : existing.config,
        secretKeys: built ? built.secretKeys : existing.secretKeys,
        updatedAt: now,
      };
      upsertInstall(updated);
      recordAudit?.({ action: "marketplace.update", target: `${id}@${scope}`, status: "ok", details: { enabled: nextEnabled } });
      return { item: (await get(id))!, install: updated };
    }

    if (entry.kind === "skill" && entry.skill) {
      const targets = await resolveSkillTargets(scope);
      if (nextEnabled) {
        const files = validateSkillFiles(entry.skill.name, entry.skill.files);
        for (const rootDir of targets) await writeSkillToRoot(rootDir, entry.skill.name, files);
      } else {
        for (const rootDir of targets) await removeSkillFromRoot(rootDir, entry.skill.name);
      }
    }

    const updated: InstalledMarketplaceItem = { ...existing, enabled: nextEnabled, updatedAt: now };
    upsertInstall(updated);
    recordAudit?.({ action: "marketplace.update", target: `${id}@${scope}`, status: "ok", details: { enabled: nextEnabled } });
    return { item: (await get(id))!, install: updated };
  }

  async function uninstall(id: string, scope = "global"): Promise<{ item: MarketplaceCatalogItem | null; removed: boolean }> {
    if (!validMarketplaceId(id) || !validMarketplaceScope(scope)) throw httpError(400, "Invalid marketplace item or scope.");
    const existing = getInstall(id, scope);
    if (!existing) return { item: await get(id), removed: false };
    const entry = (await allEntries()).find((e) => e.id === id);

    if (entry?.kind === "plugin" && entry.plugin) {
      if (scope === "global") {
        await mcp.save(entry.plugin.serverName, null);
      } else {
        const bot = await getBot(scope.slice(4));
        if (bot?.projectId) await mcp.saveProject(bot.projectId, entry.plugin.serverName, null);
      }
    } else if (entry?.kind === "skill" && entry.skill) {
      const targets = await resolveSkillTargets(scope).catch(() => []);
      for (const rootDir of targets) await removeSkillFromRoot(rootDir, entry.skill.name);
    }

    deleteInstall(id, scope);
    recordAudit?.({
      action: "marketplace.uninstall",
      target: `${id}@${scope}`,
      botSlug: scope.startsWith("bot:") ? scope.slice(4) : null,
      status: "ok",
    });
    return { item: await get(id), removed: true };
  }

  async function addCustomEntry(raw: unknown): Promise<MarketplaceEntry> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw httpError(400, "Send a JSON marketplace entry.");
    const input = raw as Partial<MarketplaceEntry>;
    const id = String(input.id ?? "").trim();
    if (!validMarketplaceId(id)) throw httpError(400, "Invalid entry id (lowercase letters, digits, hyphens).");
    if (BUILTIN_MARKETPLACE_CATALOG.some((e) => e.id === id)) throw httpError(409, `"${id}" is a built-in item.`);
    if (input.kind !== "agent" && input.kind !== "plugin" && input.kind !== "skill") throw httpError(400, "Invalid kind.");
    const name = String(input.name ?? "").trim();
    if (!name || name.length > 80) throw httpError(400, "Provide a name (1–80 characters).");
    if (input.kind === "skill") {
      if (!input.skill) throw httpError(400, "Skill entry requires skill files.");
      validateSkillFiles(input.skill.name, input.skill.files);
    }
    if (input.kind === "plugin") {
      if (!input.plugin || !/^[a-z][a-z0-9_-]{0,47}$/.test(input.plugin.serverName ?? "")) {
        throw httpError(400, "Plugin entry requires a valid serverName.");
      }
    }
    if (input.kind === "agent" && !input.agentTemplate?.instructions) {
      throw httpError(400, "Agent entry requires instructions.");
    }

    const existing = await readCustomEntries();
    if (!existing.some((e) => e.id === id) && existing.length >= MAX_CUSTOM_ENTRIES) {
      throw httpError(400, `Custom marketplace limit (${MAX_CUSTOM_ENTRIES}) reached.`);
    }
    const entry: MarketplaceEntry = {
      id,
      kind: input.kind,
      name,
      version: String(input.version ?? "1.0.0").slice(0, 32),
      publisher: String(input.publisher ?? "Custom").slice(0, 64),
      summary: String(input.summary ?? "").slice(0, 240),
      categories: Array.isArray(input.categories) && input.categories.length ? input.categories : ["other"],
      tags: Array.isArray(input.tags) ? input.tags.map(String).slice(0, 12) : [],
      icon: typeof input.icon === "string" && input.icon ? input.icon : "package",
      custom: true,
      ...(input.agentTemplate ? { agentTemplate: input.agentTemplate } : {}),
      ...(input.plugin ? { plugin: input.plugin } : {}),
      ...(input.skill ? { skill: input.skill } : {}),
    };
    const next = [...existing.filter((e) => e.id !== id), entry];
    await writeCustomEntries(next);
    recordAudit?.({ action: "marketplace.custom.save", target: id, status: "ok" });
    return entry;
  }

  return { list, get, install, update, uninstall, addCustomEntry };
}

export type MarketplaceService = ReturnType<typeof createMarketplace>;
