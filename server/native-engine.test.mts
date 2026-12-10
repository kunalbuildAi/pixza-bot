import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { startNativePixzaEngine } from "./native/engine.mts";
import { T3Client } from "./t3rpc.mts";

test("native Pixza Engine serves config, textGenerator providers, and live streaming turn with zero t3 binary", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "pixza-native-engine-"));
  const botsRoot = path.join(root, "bots");

  // Local mock OpenAI-compatible SSE API server
  const llm = http.createServer(async (req, res) => {
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "mock-model-1" }] }));
      return;
    }
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"from native engine!"}}]}\n\n');
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => llm.listen(0, "127.0.0.1", r));
  const llmPort = (llm.address() as { port: number }).port;

  const engine = await startNativePixzaEngine({
    host: "127.0.0.1",
    port: 0,
    token: "test-native-token",
    dataRoot: root,
    botsRoot,
  });

  const client = new T3Client({ baseUrl: engine.url, token: "test-native-token", timeoutMs: 8000 });
  try {
    await client.connect();

    // Add an OpenAI-compatible textGenerator via server.updateSettings
    await client.call("server.updateSettings", {
      patch: {
        textGenerators: {
          mock_openrouter: {
            kind: "openaiCompatible",
            label: "Mock OpenRouter",
            baseUrl: `http://127.0.0.1:${llmPort}/v1`,
            apiKey: "sk-test",
            enabled: true,
          },
        },
      },
    });

    const cfg = (await client.call("server.getConfig", {})) as { providers: Array<{ instanceId: string; status: string; models: Array<{ slug: string }> }> };
    const tgProvider = cfg.providers.find((p) => p.instanceId === "mock_openrouter");
    assert.ok(tgProvider, "textGenerator should appear in providers list");
    assert.equal(tgProvider.status, "ready");
    assert.equal(tgProvider.models[0]?.slug, "mock-model-1");
    const codexProv = cfg.providers.find((p) => p.instanceId === "codex");
    const claudeProv = cfg.providers.find((p) => p.instanceId === "claudeAgent");
    assert.ok(codexProv && codexProv.models.length >= 15, "codex exposes full model catalog");
    assert.ok(claudeProv && claudeProv.models.length >= 14, "claude exposes full model catalog");

    // Create project & thread & dispatch message turn
    const projRes = (await client.call("orchestration.dispatchCommand", {
      type: "project.create",
      projectId: "proj-native-1",
      title: "Native Test Bot",
      workspaceRoot: botsRoot,
    })) as { project: { id: string } };
    assert.equal(projRes.project.id, "proj-native-1");

    await client.call("orchestration.dispatchCommand", {
      type: "thread.create",
      threadId: "thread-native-1",
      projectId: "proj-native-1",
      title: "Main Thread",
      modelSelection: { instanceId: "mock_openrouter", model: "mock-model-1" },
    });

    await client.call("orchestration.dispatchCommand", {
      type: "message.dispatch",
      threadId: "thread-native-1",
      text: "Say hello",
    });

    // Poll thread projection briefly for SSE turn completion
    let assistantText = "";
    for (let i = 0; i < 30; i++) {
      const proj = (await client.call("orchestration.getThreadProjection", { threadId: "thread-native-1" })) as {
        thread: { status: string };
        turnItems: Array<{ type: string; text?: string; status: string }>;
      };
      const agentMsg = proj.turnItems.find((it) => it.type === "assistant_message");
      if (proj.thread.status === "completed" && agentMsg?.text) {
        assistantText = agentMsg.text;
        break;
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.equal(assistantText, "Hello from native engine!");
  } finally {
    client.close();
    await engine.stop();
    llm.close();
    rmSync(root, { recursive: true, force: true });
  }
});
