import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ensureLocalPixzaEngine, isLoopbackEngineUrl, sanitizeEngineLogLine } from "./pixza-engine.mts";

test("pixza-engine normalizes log lines and detects loopback urls", () => {
  assert.equal(sanitizeEngineLogLine("T3 Code listening on :3773"), "Pixza Engine listening on :3773");
  assert.equal(sanitizeEngineLogLine("Run t3 serve for T3 backend"), "Run pixza engine for Pixza backend");
  assert.deepEqual(isLoopbackEngineUrl("http://127.0.0.1:3773"), { loopback: true, host: "127.0.0.1", port: 3773 });
  assert.deepEqual(isLoopbackEngineUrl("https://remote.example:8443"), { loopback: false, host: "remote.example", port: 8443 });
});

test("ensureLocalPixzaEngine reuses already running local engine without spawning", async () => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ environmentId: "local", label: "Pixza" }));
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const addr = srv.address() as { port: number };
  const dir = mkdtempSync(path.join(tmpdir(), "pixza-engine-"));
  try {
    const res = await ensureLocalPixzaEngine({
      url: `http://127.0.0.1:${addr.port}`,
      token: "existing-token",
      tokenPath: path.join(dir, "t3-token"),
      autoStart: true,
    });
    assert.equal(res.token, "existing-token");
    assert.equal(res.engine.managed, false);
    await res.engine.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
    srv.close();
  }
});
