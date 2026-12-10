import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual, type BinaryLike } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { promisify } from "node:util";
import type { AuthUserSummary, UserRole } from "../shared/phase4.mts";
import type { ThreebotDb } from "./db.mts";
import { createRouter, type RouteContext, type SendFn } from "./routes/router.mts";

const scrypt = promisify(scryptCb) as (password: BinaryLike, salt: BinaryLike, keylen: number) => Promise<Buffer>;
const VALID_ROLES = new Set<UserRole>(["owner", "admin", "member"]);
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function sha256(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

async function hashPassword(password: string): Promise<{ salt: string; hash: string }> {
  const salt = randomBytes(16).toString("base64");
  const hash = (await scrypt(password, Buffer.from(salt, "base64"), 32)).toString("base64");
  return { salt, hash };
}

async function verifyPasswordHash(password: string, salt: string, hash: string): Promise<boolean> {
  if (!password || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

function rowToUser(row: Record<string, unknown>): AuthUserSummary {
  const role = String(row.role ?? "member");
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name ?? row.email),
    role: VALID_ROLES.has(role as UserRole) ? (role as UserRole) : "member",
    active: Number(row.active ?? 1) !== 0,
    createdAt: String(row.created_at),
    lastLoginAt: typeof row.last_login_at === "string" ? row.last_login_at : null,
  };
}

/** Optional multi-user accounts, RBAC, OIDC/SCIM provisioning hooks (F8). */
export function createMultiAuth({
  db,
  mode = process.env.AUTH_MODE === "multi" ? "multi" : "single",
  recordAudit,
}: {
  db: ThreebotDb;
  mode?: "single" | "multi";
  recordAudit?: (entry: { action: string; target?: string; status?: "ok" | "error" | "denied"; details?: Record<string, unknown> }) => void;
}) {
  function listUsers(): AuthUserSummary[] {
    const rows = db.raw
      .prepare("SELECT id, email, display_name, role, active, created_at, last_login_at FROM users ORDER BY created_at ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map(rowToUser);
  }

  function getUserByEmail(email: string): AuthUserSummary | null {
    const normalized = email.trim().toLowerCase();
    const row = db.raw
      .prepare("SELECT id, email, display_name, role, active, created_at, last_login_at FROM users WHERE email = ?")
      .get(normalized) as Record<string, unknown> | undefined;
    return row ? rowToUser(row) : null;
  }

  async function createUser({
    email,
    displayName,
    password,
    role = "member",
    oidcSubject,
    scimExternalId,
  }: {
    email: string;
    displayName?: string;
    password?: string;
    role?: UserRole;
    oidcSubject?: string;
    scimExternalId?: string;
  }): Promise<AuthUserSummary> {
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      throw Object.assign(new Error("Enter a valid email address."), { status: 400 });
    }
    if (!VALID_ROLES.has(role)) {
      throw Object.assign(new Error("Role must be owner, admin, or member."), { status: 400 });
    }
    if (getUserByEmail(normalized)) {
      throw Object.assign(new Error("A user with this email already exists."), { status: 409 });
    }
    const creds = password ? await hashPassword(password) : null;
    const id = `usr_${randomUUID()}`;
    const now = new Date().toISOString();
    const label = (displayName?.trim() || normalized.split("@")[0]).slice(0, 80);
    db.raw
      .prepare(
        "INSERT INTO users (id, email, display_name, role, password_salt, password_hash, oidc_subject, scim_external_id, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)",
      )
      .run(id, normalized, label, role, creds?.salt ?? null, creds?.hash ?? null, oidcSubject ?? null, scimExternalId ?? null, now);
    recordAudit?.({ action: "auth.user.created", target: normalized, status: "ok", details: { role } });
    return { id, email: normalized, displayName: label, role, active: true, createdAt: now, lastLoginAt: null };
  }

  function updateUser(id: string, patch: { role?: UserRole; active?: boolean; displayName?: string }): AuthUserSummary {
    const existing = db.raw
      .prepare("SELECT id, email, display_name, role, active, created_at, last_login_at FROM users WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) throw Object.assign(new Error("User not found."), { status: 404 });
    const role = patch.role ?? (existing.role as UserRole);
    if (!VALID_ROLES.has(role)) throw Object.assign(new Error("Invalid role."), { status: 400 });
    const active = patch.active === undefined ? Number(existing.active) !== 0 : patch.active;
    const displayName = patch.displayName?.trim() || String(existing.display_name);
    db.raw.prepare("UPDATE users SET role = ?, active = ?, display_name = ? WHERE id = ?").run(role, active ? 1 : 0, displayName, id);
    recordAudit?.({ action: "auth.user.updated", target: String(existing.email), status: "ok", details: { role, active } });
    return { ...rowToUser(existing), role, active, displayName };
  }

  async function authenticatePassword(email: string, password: string): Promise<{ user: AuthUserSummary; sessionToken: string } | null> {
    const normalized = email.trim().toLowerCase();
    const row = db.raw
      .prepare("SELECT * FROM users WHERE email = ?")
      .get(normalized) as Record<string, unknown> | undefined;
    if (!row || Number(row.active) === 0 || typeof row.password_salt !== "string" || typeof row.password_hash !== "string") {
      return null;
    }
    const ok = await verifyPasswordHash(password, row.password_salt, row.password_hash);
    if (!ok) return null;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
    const token = `ms_${randomBytes(24).toString("hex")}`;
    db.raw
      .prepare("INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .run(sha256(token), String(row.id), now.toISOString(), expiresAt);
    db.raw.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(now.toISOString(), String(row.id));
    recordAudit?.({ action: "auth.login", target: normalized, status: "ok" });
    return { user: { ...rowToUser(row), lastLoginAt: now.toISOString() }, sessionToken: token };
  }

  function resolveSession(token: string): AuthUserSummary | null {
    if (!token) return null;
    const row = db.raw
      .prepare(
        "SELECT u.id, u.email, u.display_name, u.role, u.active, u.created_at, u.last_login_at, s.expires_at FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
      )
      .get(sha256(token)) as (Record<string, unknown> & { expires_at?: string }) | undefined;
    if (!row || Number(row.active) === 0) return null;
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
      db.raw.prepare("DELETE FROM user_sessions WHERE token_hash = ?").run(sha256(token));
      return null;
    }
    return rowToUser(row);
  }

  function revokeSession(token: string) {
    if (token) db.raw.prepare("DELETE FROM user_sessions WHERE token_hash = ?").run(sha256(token));
  }

  return {
    mode,
    listUsers,
    getUserByEmail,
    createUser,
    updateUser,
    authenticatePassword,
    resolveSession,
    revokeSession,
  };
}

export type MultiAuthService = ReturnType<typeof createMultiAuth>;

export function createMultiAuthRoutes({
  auth,
  send,
  readBody,
  requireJson,
  scimToken = process.env.SCIM_BEARER_TOKEN?.trim() || undefined,
}: {
  auth: MultiAuthService;
  send: SendFn;
  readBody: (req: IncomingMessage, limit?: number) => Promise<any>;
  requireJson: (req: IncomingMessage) => void;
  scimToken?: string;
}) {
  const router = createRouter();
  const safe = (fn: (ctx: RouteContext) => Promise<unknown> | unknown) => async (ctx: RouteContext) => {
    try {
      return send(ctx.res, 200, await fn(ctx), { "cache-control": "no-store" });
    } catch (error) {
      const status = Number((error as { status?: number }).status) || 500;
      return send(ctx.res, status, { error: status === 500 ? "Auth request failed." : String((error as Error).message) });
    }
  };

  router.get("/api/auth/users", safe(() => ({ mode: auth.mode, users: auth.listUsers() })));

  router.post("/api/auth/users", safe(async ({ req }) => {
    requireJson(req);
    const body = (await readBody(req, 32 * 1024)) as Record<string, unknown>;
    const user = await auth.createUser({
      email: String(body?.email ?? ""),
      displayName: typeof body?.displayName === "string" ? body.displayName : undefined,
      password: typeof body?.password === "string" ? body.password : undefined,
      role: (typeof body?.role === "string" ? body.role : "member") as UserRole,
    });
    return { user };
  }));

  router.patch(/^\/api\/auth\/users\/([\w-]+)$/, safe(async ({ req, match }) => {
    requireJson(req);
    const body = (await readBody(req, 16 * 1024)) as Record<string, unknown>;
    const user = auth.updateUser(match![1], {
      role: typeof body?.role === "string" ? (body.role as UserRole) : undefined,
      active: typeof body?.active === "boolean" ? body.active : undefined,
      displayName: typeof body?.displayName === "string" ? body.displayName : undefined,
    });
    return { user };
  }));

  router.post("/api/auth/login-multi", safe(async ({ req }) => {
    requireJson(req);
    const body = (await readBody(req, 8 * 1024)) as Record<string, unknown>;
    const result = await auth.authenticatePassword(String(body?.email ?? ""), String(body?.password ?? ""));
    if (!result) throw Object.assign(new Error("Invalid email or password."), { status: 401 });
    return result;
  }));

  // Optional SCIM 2.0 user provisioning hook when SCIM_BEARER_TOKEN is configured.
  router.post("/api/scim/v2/Users", safe(async ({ req }) => {
    if (!scimToken || req.headers.authorization !== `Bearer ${scimToken}`) {
      throw Object.assign(new Error("Unauthorized SCIM request."), { status: 401 });
    }
    requireJson(req);
    const body = (await readBody(req, 32 * 1024)) as Record<string, unknown>;
    const email = String(body?.userName ?? body?.email ?? "");
    const user = await auth.createUser({
      email,
      displayName: typeof body?.displayName === "string" ? body.displayName : undefined,
      scimExternalId: typeof body?.externalId === "string" ? body.externalId : undefined,
      role: "member",
    });
    return { schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], id: user.id, userName: user.email, active: user.active };
  }));

  return { handle: router.handle };
}
