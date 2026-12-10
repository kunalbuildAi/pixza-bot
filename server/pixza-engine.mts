import { execFile, spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants, randomBytes } from "node:crypto";
import { constants as fsAccessConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { startNativePixzaEngine } from "./native/engine.mts";

const execFileAsync = promisify(execFile);

export type ManagedEngineHandle = {
  managed: boolean;
  native: boolean;
  pid: number | null;
  stop: () => Promise<void>;
};

export type EnsureEngineOptions = {
  url: string;
  token: string;
  tokenPath: string;
  dataRoot?: string;
  botsRoot?: string;
  autoStart?: boolean;
  useExternalT3?: boolean;
  engineBin?: string;
  onLog?: (line: string) => void;
};

export function sanitizeEngineLogLine(line: string): string {
  return line
    .replace(/\bT3 Code\b/gi, "Pixza Engine")
    .replace(/\bt3 serve\b/gi, "pixza engine")
    .replace(/\bT3\b/g, "Pixza");
}

export function isLoopbackEngineUrl(rawUrl: string): { loopback: boolean; host: string; port: number } | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
    const loopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
    return { loopback, host: parsed.hostname.replace(/^\[|\]$/g, ""), port };
  } catch {
    return null;
  }
}

export async function probeEngine(url: string, timeoutMs = 1500): Promise<boolean> {
  const base = url.replace(/\/$/, "");
  for (const suffix of ["/.well-known/t3/environment", "/api/health", "/"]) {
    try {
      const res = await fetch(`${base}${suffix}`, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.status < 500) return true;
    } catch {
      // try next probe
    }
  }
  return false;
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, process.platform === "win32" ? fsAccessConstants.F_OK : fsAccessConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function findEngineBinary(explicitBin?: string): Promise<string | null> {
  const candidates: string[] = [];
  if (explicitBin?.trim()) candidates.push(explicitBin.trim());
  const home = os.homedir();
  const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const dirs = process.platform === "win32"
    ? [...pathDirs, path.join(home, "AppData", "Roaming", "npm"), path.join(home, ".local", "bin")]
    : [...pathDirs, path.join(home, ".npm-global", "bin"), path.join(home, ".local", "bin"), "/usr/local/bin", "/opt/homebrew/bin"];
  const names = process.platform === "win32" ? ["t3.cmd", "t3.exe", "t3"] : ["t3"];
  for (const dir of [...new Set(dirs)]) {
    for (const name of names) candidates.push(path.join(dir, name));
  }
  for (const candidate of candidates) {
    if (await isExecutable(candidate)) return candidate;
  }
  return null;
}

async function issueExternalToken(bin: string): Promise<string | null> {
  try {
    const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const { stdout } = await execFileAsync(
      bin,
      ["auth", "session", "issue", "--ttl", "365d", "--label", "pixza", "--token-only"],
      { shell: useShell, timeout: 15_000, windowsHide: true },
    );
    const issued = stdout.trim().split(/\r?\n/).pop()?.trim() ?? "";
    return issued || null;
  } catch {
    return null;
  }
}

function forwardEngineOutput(stream: NodeJS.ReadableStream | null, onLog: (line: string) => void) {
  if (!stream) return;
  let buffer = "";
  stream.on("data", (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const raw of lines) {
      const cleaned = sanitizeEngineLogLine(raw.trim());
      if (cleaned) onLog(`[pixza-engine] ${cleaned}`);
    }
  });
}

export async function ensureLocalPixzaEngine(
  options: EnsureEngineOptions,
): Promise<{ url: string; token: string; engine: ManagedEngineHandle }> {
  const onLog = options.onLog ?? ((line: string) => console.log(line));
  const parsed = isLoopbackEngineUrl(options.url);
  let token = options.token.trim();
  const noopHandle: ManagedEngineHandle = {
    managed: false,
    native: false,
    pid: null,
    stop: async () => {},
  };

  if (!parsed || !parsed.loopback || options.autoStart === false) {
    return { url: options.url, token, engine: noopHandle };
  }

  // If a test fixture or already-running external engine is explicitly answering when external mode is requested, reuse it.
  if (await probeEngine(options.url, 700)) {
    return { url: options.url, token, engine: noopHandle };
  }

  // Default: run Pixza's own built-in native engine directly in-process (zero t3 binary).
  if (!options.useExternalT3) {
    if (!token) {
      token = randomBytes(32).toString("hex");
      await fs.mkdir(path.dirname(options.tokenPath), { recursive: true });
      await fs.writeFile(options.tokenPath, `${token}\n`, { mode: 0o600 });
    }
    const dataRoot = options.dataRoot ?? path.dirname(options.tokenPath);
    const botsRoot = options.botsRoot ?? path.join(dataRoot, "bots");
    let srv;
    try {
      srv = await startNativePixzaEngine({
        host: parsed.host,
        port: parsed.port,
        token,
        dataRoot,
        botsRoot,
        onLog,
      });
    } catch {
      srv = await startNativePixzaEngine({
        host: parsed.host,
        port: 0,
        token,
        dataRoot,
        botsRoot,
        onLog,
      });
    }
    return {
      url: srv.url,
      token,
      engine: {
        managed: true,
        native: true,
        pid: process.pid,
        stop: srv.stop,
      },
    };
  }

  // Legacy opt-in external T3 mode (only if PIXZA_EXTERNAL_ENGINE=1)
  const bin = await findEngineBinary(options.engineBin);
  if (!token && bin) {
    const issued = await issueExternalToken(bin);
    if (issued) {
      token = issued;
      await fs.mkdir(path.dirname(options.tokenPath), { recursive: true });
      await fs.writeFile(options.tokenPath, `${token}\n`, { mode: 0o600 });
    }
  }
  if (!bin) return { url: options.url, token, engine: noopHandle };

  let stopping = false;
  let currentChild: ChildProcess | null = null;
  let restartTimer: NodeJS.Timeout | null = null;
  let backoffMs = 1500;

  const launch = (): ChildProcess => {
    const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const child = spawn(bin, ["serve", "--port", String(parsed.port), "--host", parsed.host, "--no-browser"], {
      stdio: ["ignore", "pipe", "pipe"],
      shell: useShell,
      windowsHide: true,
    });
    currentChild = child;
    forwardEngineOutput(child.stdout, onLog);
    forwardEngineOutput(child.stderr, onLog);
    child.on("exit", (code, signal) => {
      if (currentChild === child) currentChild = null;
      if (stopping) return;
      onLog(`[pixza-engine] exited (code=${code ?? "null"}, signal=${signal ?? "none"}); restarting`);
      const delay = backoffMs;
      backoffMs = Math.min(backoffMs * 2, 10_000);
      restartTimer = setTimeout(() => { if (!stopping) launch(); }, delay);
      restartTimer.unref();
    });
    return child;
  };

  const first = launch();
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline && !stopping) {
    if (await probeEngine(options.url, 900)) {
      backoffMs = 1500;
      break;
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  return {
    url: options.url,
    token,
    engine: {
      managed: true,
      native: false,
      pid: first.pid ?? null,
      stop: async () => {
        stopping = true;
        if (restartTimer) clearTimeout(restartTimer);
        if (currentChild && !currentChild.killed) {
          try { currentChild.kill(); } catch {}
        }
      },
    },
  };
}
