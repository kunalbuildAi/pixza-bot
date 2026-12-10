import assert from "node:assert/strict";
import test from "node:test";
import type { OutgoingHttpHeaders, ServerResponse } from "node:http";
import { createProviderRoutes, detectHostProviders } from "./routes/providers.mts";

test("detectHostProviders returns known CLI entries and local server probe shapes", async () => {
  const result = await detectHostProviders();
  assert.ok(Array.isArray(result.clis));
  assert.ok(result.clis.some((cli) => cli.id === "hermes" && cli.driver === "acpRegistry"));
  assert.ok(result.clis.some((cli) => cli.id === "opencode" && cli.driver === "opencode"));
  assert.equal(typeof result.localServers.ollama.reachable, "boolean");
  assert.ok(Array.isArray(result.localServers.ollama.models));
  assert.equal(typeof result.localServers.opencode.reachable, "boolean");
});

test("createProviderRoutes responds on GET /api/providers/detect", async () => {
  let status = 0;
  let body: unknown = null;
  const routes = createProviderRoutes({
    send: (_res: ServerResponse, code: number, data: unknown, _headers?: OutgoingHttpHeaders) => {
      status = code;
      body = data;
    },
  });
  const handled = await routes.handle(
    { method: "GET" } as never,
    {} as never,
    new URL("http://127.0.0.1:3780/api/providers/detect"),
  );
  assert.equal(handled, true);
  assert.equal(status, 200);
  assert.ok(body && typeof body === "object" && "clis" in body);
});

test("POST /api/providers/install rejects non-allowlisted driver names", async () => {
  let status = 0;
  let body: unknown = null;
  const routes = createProviderRoutes({
    send: (_res: ServerResponse, code: number, data: unknown) => {
      status = code;
      body = data;
    },
    readBody: async () => ({ driver: "evil-pkg && whoami" }),
    requireJson: () => {},
  });
  const handled = await routes.handle(
    { method: "POST" } as never,
    {} as never,
    new URL("http://127.0.0.1:3780/api/providers/install"),
  );
  assert.equal(handled, true);
  assert.equal(status, 400);
  assert.match(String((body as { error?: string }).error ?? ""), /Unsupported/);
});
