import {
  extractHttpOrigin,
  type BrowserExtPendingApproval,
  type BrowserExtTab,
  type BrowserExtTokenView,
  type BrowserSiteDecision,
  type BrowserSitePermission,
} from "../../../shared/browser-ext.mts";

export {
  extractHttpOrigin,
  type BrowserExtPendingApproval,
  type BrowserExtTab,
  type BrowserExtTokenView,
  type BrowserSiteDecision,
  type BrowserSitePermission,
};

export type BrowserExtStatus = {
  connected: boolean;
  clientCount: number;
  tabs: BrowserExtTab[];
  tokens: BrowserExtTokenView[];
  permissions: BrowserSitePermission[];
  pending: BrowserExtPendingApproval[];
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

export const browserExtApi = {
  status: () => jsonReq<BrowserExtStatus>("/api/browser-ext/status"),
  createToken: (label = "Chrome Extension") =>
    jsonReq<BrowserExtTokenView & { token: string }>("/api/browser-ext/tokens", {
      method: "POST",
      body: JSON.stringify({ label }),
    }),
  revokeToken: (id: string) =>
    jsonReq<{ removed: boolean }>(`/api/browser-ext/tokens/${encodeURIComponent(id)}`, { method: "DELETE" }),
  setPermission: (origin: string, decision: "allow" | "deny") =>
    jsonReq<{ permission: BrowserSitePermission }>("/api/browser-ext/permissions", {
      method: "PUT",
      body: JSON.stringify({ origin, decision }),
    }),
  deletePermission: (origin: string) =>
    jsonReq<{ removed: boolean }>(`/api/browser-ext/permissions?origin=${encodeURIComponent(origin)}`, {
      method: "DELETE",
    }),
  resolveApproval: (id: string, decision: BrowserSiteDecision) =>
    jsonReq<{ ok: boolean }>(`/api/browser-ext/approvals/${encodeURIComponent(id)}`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    }),
};
