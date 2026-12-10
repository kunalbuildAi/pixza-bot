import {
  MARKETPLACE_CATEGORIES,
  filterMarketplaceItems,
  scopeLabel,
  type InstalledMarketplaceItem,
  type MarketplaceCatalogItem,
  type MarketplaceCategory,
  type MarketplaceEntry,
  type MarketplaceKind,
} from "../../../shared/marketplace.mts";
import type { Bot } from "./types";

export {
  MARKETPLACE_CATEGORIES,
  filterMarketplaceItems,
  scopeLabel,
  type InstalledMarketplaceItem,
  type MarketplaceCatalogItem,
  type MarketplaceCategory,
  type MarketplaceEntry,
  type MarketplaceKind,
};

async function jsonReq<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: init.body ? { "content-type": "application/json", ...(init.headers ?? {}) } : init.headers,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((body as { error?: string }).error ?? `HTTP ${res.status}`), { status: res.status });
  return body as T;
}

export function pluginIconDomain(item: Pick<MarketplaceCatalogItem, "kind" | "plugin">): string | null {
  if (item.kind !== "plugin" || item.plugin?.transport !== "http" || !item.plugin.url) return null;
  try {
    return new URL(item.plugin.url).hostname.replace(/^mcp\./, "");
  } catch {
    return null;
  }
}

export const marketplaceApi = {
  list: (filters?: { kind?: MarketplaceKind | "all"; category?: MarketplaceCategory | "all"; q?: string; installed?: boolean }) => {
    const query = new URLSearchParams();
    if (filters?.kind && filters.kind !== "all") query.set("kind", filters.kind);
    if (filters?.category && filters.category !== "all") query.set("category", filters.category);
    if (filters?.q) query.set("q", filters.q);
    if (filters?.installed) query.set("installed", "1");
    const suffix = query.size ? `?${query}` : "";
    return jsonReq<{ items: MarketplaceCatalogItem[]; counts: { total: number; installed: number } }>(`/api/marketplace${suffix}`);
  },
  get: (id: string) => jsonReq<{ item: MarketplaceCatalogItem }>(`/api/marketplace/${encodeURIComponent(id)}`),
  install: (
    id: string,
    body: { scope?: string; config?: Record<string, string>; secrets?: Record<string, string>; botName?: string },
  ) =>
    jsonReq<{ item: MarketplaceCatalogItem; install: InstalledMarketplaceItem; createdBot?: Bot }>(
      `/api/marketplace/${encodeURIComponent(id)}/install`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  update: (
    id: string,
    body: { scope: string; enabled?: boolean; config?: Record<string, string>; secrets?: Record<string, string> },
  ) =>
    jsonReq<{ item: MarketplaceCatalogItem; install: InstalledMarketplaceItem }>(
      `/api/marketplace/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(body) },
    ),
  uninstall: (id: string, scope = "global") =>
    jsonReq<{ item: MarketplaceCatalogItem | null; removed: boolean }>(
      `/api/marketplace/${encodeURIComponent(id)}?scope=${encodeURIComponent(scope)}`,
      { method: "DELETE" },
    ),
  addCustom: (entry: Partial<MarketplaceEntry>) =>
    jsonReq<{ entry: MarketplaceEntry }>("/api/marketplace/custom", {
      method: "POST",
      body: JSON.stringify(entry),
    }),
};
