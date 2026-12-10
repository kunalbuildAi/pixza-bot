// Unified Desktop Supervisor (I3): manages Pixza Bot gateway & auto-managed Pixza Engine in one supervised process tree.
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const T3_PORT = Number(process.env.T3_PORT) || 3773;
const T3_HOST = process.env.T3_HOST || "127.0.0.1";
const PORT = Number(process.env.PORT) || 3780;
const HOST = process.env.HOST || "127.0.0.1";

let stopping = false;
const children = new Set<ChildProcess>();

function launchManaged(name: string, cmd: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...extraEnv },
    stdio: "inherit",
    shell: process.platform === "win32" && !cmd.endsWith(".exe"),
    windowsHide: true,
  });
  children.add(child);
  child.on("exit", (code, signal) => {
    children.delete(child);
    if (stopping) return;
    console.error(`[supervisor] ${name} exited (code=${code ?? "null"}, signal=${signal ?? "none"}); restarting in 2s`);
    setTimeout(() => {
      if (!stopping) launchManaged(name, cmd, args, extraEnv);
    }, 2000).unref();
  });
  return child;
}

async function waitForHealth(url: string, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !stopping) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (res.ok || res.status < 500) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function main() {
  console.log(`[supervisor] starting Pixza Bot (Engine ${T3_HOST}:${T3_PORT}, Gateway ${HOST}:${PORT})`);
  launchManaged("pixza-gateway", process.execPath, ["--env-file-if-exists=.env", "server/gateway.mjs"], {
    PORT: String(PORT),
    HOST,
    PIXZA_ENGINE_URL: process.env.PIXZA_ENGINE_URL || process.env.T3_URL || `http://${T3_HOST}:${T3_PORT}`,
  });

  const ok = await waitForHealth(`http://${HOST}:${PORT}/api/health`);
  console.log(
    ok
      ? `[supervisor] Pixza Bot ready at http://${HOST}:${PORT}`
      : `[supervisor] Pixza Bot gateway starting at http://${HOST}:${PORT}`,
  );
}

const shutdown = () => {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try { child.kill(); } catch {}
  }
  setTimeout(() => process.exit(0), 300).unref();
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

void main();
