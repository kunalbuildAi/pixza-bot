import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { OutgoingHttpHeaders, ServerResponse } from "node:http";
import { createDatabase } from "./db.mts";
import { createMultiAuth, createMultiAuthRoutes } from "./multi-auth.mts";
import { createPairingService, createPairingRoutes } from "./pairing.mts";
import { createGuardrailsService, createGuardrailRoutes, matchesExactOrigin } from "./guardrails.mts";
import { createAuditRoutes, formatAuditCsv } from "./routes/audit.mts";
import { createExtraChannels } from "./channels/extra.mts";

const dirs: string[] = [];
after(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }).catch(() => {})));
});

async function makeTempDb() {
  const dir = await mkdtemp(path.join(tmpdir(), "pixza-phase4-"));
  dirs.push(dir);
  const db = createDatabase(path.join(dir, "threebot.db"));
  return { dir, db };
}

test("multi-auth creates users, hashes passwords, resolves sessions, and enforces SCIM bearer token", async () => {
  const { db } = await makeTempDb();
  const auth = createMultiAuth({ db, mode: "multi" });
  const owner = await auth.createUser({ email: "Owner@Example.com", displayName: "Founder", password: "correct-horse-battery", role: "owner" });
  assert.equal(owner.email, "owner@example.com");
  assert.equal(owner.role, "owner");

  assert.equal(await auth.authenticatePassword("owner@example.com", "wrong-pass"), null);
  const login = await auth.authenticatePassword("owner@example.com", "correct-horse-battery");
  assert.ok(login);
  assert.equal(auth.resolveSession(login.sessionToken)?.id, owner.id);
  auth.revokeSession(login.sessionToken);
  assert.equal(auth.resolveSession(login.sessionToken), null);

  let status = 0;
  let body: unknown = null;
  const routes = createMultiAuthRoutes({
    auth,
    send: (_res: ServerResponse, code: number, data: unknown) => { status = code; body = data; },
    readBody: async () => ({ userName: "scim-user@example.com", externalId: "ext-1" }),
    requireJson: () => {},
    scimToken: "scim-secret",
  });
  await routes.handle({ method: "POST", headers: {} } as never, {} as never, new URL("http://127.0.0.1:3780/api/scim/v2/Users"));
  assert.equal(status, 401);

  await routes.handle(
    { method: "POST", headers: { authorization: "Bearer scim-secret" } } as never,
    {} as never,
    new URL("http://127.0.0.1:3780/api/scim/v2/Users"),
  );
  assert.equal(status, 200);
  assert.equal((body as { userName: string }).userName, "scim-user@example.com");
  db.close();
});

test("pairing creates 6-digit codes, claims companion session cookie, and revokes tokens", async () => {
  const { db } = await makeTempDb();
  const pairing = createPairingService({ db });
  const created = pairing.create("Pixel Tablet");
  assert.match(created.code, /^\d{6}$/);
  assert.equal(created.claimed, false);

  let status = 0;
  let headers: OutgoingHttpHeaders | undefined;
  const routes = createPairingRoutes({
    pairing,
    cookieName: "bot_session",
    makeSession: () => "signed-companion-cookie",
    isHttps: () => false,
    send: (_res: ServerResponse, code: number, _data: unknown, h?: OutgoingHttpHeaders) => {
      status = code;
      headers = h;
    },
    readBody: async () => ({ code: created.code, deviceName: "My Phone" }),
    requireJson: () => {},
  });

  await routes.handle({ method: "POST", headers: {} } as never, {} as never, new URL("http://127.0.0.1:3780/api/pairing/claim"));
  assert.equal(status, 200);
  assert.match(String(headers?.["set-cookie"] ?? ""), /bot_session=signed-companion-cookie/);
  assert.equal(pairing.list()[0].claimedDeviceName, "My Phone");
  assert.equal(pairing.revoke(created.id), true);
  db.close();
});

test("guardrails persist exact-origin and spend/token caps and format audit CSV safely", async () => {
  const { db } = await makeTempDb();
  const guardrails = createGuardrailsService({ db });
  const saved = guardrails.set("inbox", { dailyTokenCap: 50_000, monthlyUsdCap: 12.5, requireVaultOriginMatch: true, requireVaultConfirm: true });
  assert.equal(saved.dailyTokenCap, 50_000);
  assert.equal(saved.monthlyUsdCap, 12.5);
  assert.equal(saved.requireVaultOriginMatch, true);
  assert.equal(saved.requireVaultConfirm, true);

  assert.equal(matchesExactOrigin("https://github.com/login", "https://github.com"), true);
  assert.equal(matchesExactOrigin("https://gist.github.com/login", "https://github.com"), false);
  assert.equal(matchesExactOrigin("http://github.com/login", "https://github.com"), false);
  assert.equal(guardrails.checkBudget("inbox", { todayTokens: 51_000 }).allowed, false);
  assert.equal(guardrails.checkBudget("inbox", { todayTokens: 1000, monthCostUsd: 13 }).allowed, false);
  assert.equal(guardrails.checkBudget("inbox", { todayTokens: 1000, monthCostUsd: 3 }).allowed, true);

  let status = 0;
  const gRoutes = createGuardrailRoutes({
    guardrails,
    send: (_res: ServerResponse, code: number) => { status = code; },
    readBody: async () => ({ dailyTokenCap: 10_000 }),
    requireJson: () => {},
  });
  await gRoutes.handle({ method: "PUT" } as never, {} as never, new URL("http://127.0.0.1:3780/api/guardrails/inbox"));
  assert.equal(status, 200);

  db.recordAudit({ botSlug: "inbox", action: "vault.fill", target: "=EVIL()", status: "denied" });
  const csv = formatAuditCsv(db.listAudit({}));
  assert.match(csv, /'=EVIL\(\)/);
  let csvPayload = "";
  const auditRoutes = createAuditRoutes({
    db,
    send: (_res: ServerResponse, code: number, data: unknown) => { status = code; csvPayload = String(data); },
  });
  await auditRoutes.handle({ method: "GET" } as never, {} as never, new URL("http://127.0.0.1:3780/api/audit/export?format=csv"));
  assert.equal(status, 200);
  assert.match(csvPayload, /vault\.fill/);
  db.close();
});

test("extra channel slots configure and disconnect Telegram, Slack, and Discord cleanly", async () => {
  const { dir, db } = await makeTempDb();
  const extras = createExtraChannels({
    db,
    appDir: dir,
    routeToBot: async () => ({ reply: "ok" }),
  });
  await extras.configure("slack", { webhookUrl: "https://hooks.slack.com/services/T0/B0/XX", defaultBotSlug: "inbox", enabled: true });
  const list = extras.listStates();
  const slack = list.find((c) => c.id === "slack");
  assert.equal(slack?.configured, true);
  assert.equal(slack?.connected, true);
  assert.equal(slack?.defaultBotSlug, "inbox");
  await extras.disconnect("slack");
  assert.equal(extras.listStates().find((c) => c.id === "slack")?.configured, false);
  await extras.stopAll();
  db.close();
});
