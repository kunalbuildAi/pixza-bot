export type BrowserSiteDecision = "allow" | "once" | "deny";

export type BrowserSitePermission = {
  origin: string;
  decision: "allow" | "deny";
  updatedAt: string;
};

export type BrowserExtTab = {
  tabId: number;
  windowId?: number;
  url: string;
  title: string;
  active: boolean;
  groupId?: number;
};

export type BrowserExtAction =
  | "navigate"
  | "click"
  | "type"
  | "scroll"
  | "back"
  | "forward"
  | "reload";

export type BrowserExtElement = {
  ref: string;
  tag: string;
  role?: string;
  label: string;
  type?: string;
};

export type BrowserExtSnapshot = {
  tabId: number;
  url: string;
  title: string;
  selection?: string;
  textPreview: string;
  elements: BrowserExtElement[];
};

export type BrowserExtPendingApproval = {
  id: string;
  origin: string;
  action: string;
  tabId?: number;
  url?: string;
  createdAt: string;
};

export type BrowserExtTokenView = {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
};

/** Extract normalized http(s) origin without credentials, returning null for unsupported schemes. */
export function extractHttpOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function isValidNavigableUrl(rawUrl: string): boolean {
  return extractHttpOrigin(rawUrl) !== null && rawUrl.length <= 2048;
}
