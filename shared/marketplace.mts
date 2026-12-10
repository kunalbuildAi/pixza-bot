export type MarketplaceKind = "agent" | "plugin" | "skill";

export type MarketplaceCategory =
  | "data-analytics"
  | "design"
  | "coding"
  | "productivity"
  | "documents"
  | "research"
  | "automation"
  | "other";

export type MarketplaceField = {
  key: string;
  label: string;
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
  description?: string;
  defaultValue?: string;
};

export type MarketplacePluginSpec = {
  transport: "stdio" | "http";
  serverName: string;
  command?: string;
  args?: string[];
  url?: string;
  fields: MarketplaceField[];
  /** Maps field keys to env var names (stdio) or HTTP header names (http). */
  envMap?: Record<string, string>;
  headerMap?: Record<string, string>;
  oauth?: boolean;
};

export type MarketplaceAgentTemplate = {
  role: string;
  shape: string;
  color: string;
  instructions: string;
  skills?: string[];
  recommendedPlugins?: string[];
};

export type MarketplaceSkillSpec = {
  name: string;
  harnesses?: string[];
  files: Array<{ path: string; content: string }>;
};

export interface MarketplaceEntry {
  id: string;
  kind: MarketplaceKind;
  name: string;
  version: string;
  publisher: string;
  summary: string;
  categories: MarketplaceCategory[];
  tags: string[];
  icon: string;
  featured?: boolean;
  custom?: boolean;
  agentTemplate?: MarketplaceAgentTemplate;
  plugin?: MarketplacePluginSpec;
  skill?: MarketplaceSkillSpec;
}

export interface InstalledMarketplaceItem {
  id: string;
  scope: string; // "global" | "bot:<slug>"
  kind: MarketplaceKind;
  version: string;
  enabled: boolean;
  config: Record<string, string>;
  secretKeys: string[];
  installedAt: string;
  updatedAt: string;
}

export interface MarketplaceCatalogItem extends MarketplaceEntry {
  installs: InstalledMarketplaceItem[];
}

export const MARKETPLACE_CATEGORIES: Array<{ id: "all" | MarketplaceCategory; label: string }> = [
  { id: "all", label: "All" },
  { id: "productivity", label: "Productivity" },
  { id: "coding", label: "Coding" },
  { id: "automation", label: "Automation" },
  { id: "research", label: "Research" },
  { id: "documents", label: "Documents" },
  { id: "design", label: "Design" },
  { id: "data-analytics", label: "Data & Analytics" },
  { id: "other", label: "Other" },
];

export const MARKETPLACE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MARKETPLACE_SCOPE_RE = /^(?:global|bot:[a-z0-9][a-z0-9-]{0,62})$/;

export function validMarketplaceId(id: string): boolean {
  return MARKETPLACE_ID_RE.test(id);
}

export function validMarketplaceScope(scope: string): boolean {
  return MARKETPLACE_SCOPE_RE.test(scope);
}

export function scopeLabel(scope: string, botNames?: Record<string, string>): string {
  if (scope === "global") return "All Bots (Global)";
  if (scope.startsWith("bot:")) {
    const slug = scope.slice(4);
    return botNames?.[slug] ? `Bot: ${botNames[slug]}` : `Bot: ${slug}`;
  }
  return scope;
}

export function filterMarketplaceItems<T extends MarketplaceCatalogItem>(
  items: readonly T[],
  opts: {
    kind?: MarketplaceKind | "all";
    category?: MarketplaceCategory | "all";
    q?: string;
    installedOnly?: boolean;
  },
): T[] {
  const query = (opts.q ?? "").trim().toLocaleLowerCase();
  return items.filter((item) => {
    if (opts.kind && opts.kind !== "all" && item.kind !== opts.kind) return false;
    if (opts.category && opts.category !== "all" && !item.categories.includes(opts.category)) return false;
    if (opts.installedOnly && item.installs.length === 0) return false;
    if (!query) return true;
    return [item.name, item.id, item.publisher, item.summary, ...item.tags, ...item.categories]
      .some((field) => field.toLocaleLowerCase().includes(query));
  });
}
