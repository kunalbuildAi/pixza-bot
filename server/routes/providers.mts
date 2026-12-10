import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { IncomingMessage } from "node:http";
import { createRouter, type SendFn } from "./router.mts";

const execFileAsync = promisify(execFile);

export type HostCliStatus = {
  id: string;
  label: string;
  driver: string;
  installed: boolean;
  path: string | null;
  npmPackage?: string;
  installHint?: string;
};

export type ProviderDetectionResult = {
  clis: HostCliStatus[];
  localServers: {
    ollama: { reachable: boolean; models: string[] };
    opencode: { reachable: boolean };
  };
};

const KNOWN_CLIS: ReadonlyArray<{
  id: string;
  label: string;
  driver: string;
  commands: readonly string[];
  npmPackage?: string;
  installHint?: string;
}> = [
  { id: "claude", label: "Claude Code", driver: "claudeAgent", commands: ["claude"], npmPackage: "@anthropic-ai/claude-code", installHint: "npm install -g @anthropic-ai/claude-code" },
  { id: "codex", label: "Codex CLI", driver: "codex", commands: ["codex"], npmPackage: "@openai/codex", installHint: "npm install -g @openai/codex" },
  { id: "hermes", label: "Hermes Agent", driver: "acpRegistry", commands: ["hermes"], installHint: "Install Hermes Agent from https://hermes-agent.nousresearch.com" },
  { id: "opencode", label: "OpenCode", driver: "opencode", commands: ["opencode"], npmPackage: "opencode-ai", installHint: "npm install -g opencode-ai" },
  { id: "gemini", label: "Gemini CLI", driver: "antigravity", commands: ["gemini"], npmPackage: "@google/gemini-cli", installHint: "npm install -g @google/gemini-cli" },
  { id: "pi", label: "Pi Agent", driver: "pi", commands: ["pi"], npmPackage: "@mariozechner/pi-coding-agent", installHint: "npm install -g @mariozechner/pi-coding-agent" },
  { id: "kiro", label: "AWS Kiro", driver: "kiro", commands: ["kiro-cli", "kiro"], installHint: "Install Kiro CLI from https://kiro.dev" },
  { id: "cursor", label: "Grok Build / Cursor", driver: "cursor", commands: ["cursor-agent", "cursor"], installHint: "Install Cursor Agent CLI" },
  { id: "ollama", label: "Ollama", driver: "ollama", commands: ["ollama"], installHint: "Install Ollama from https://ollama.com" },
  { id: "fx", label: "fx", driver: "fx", commands: ["fx"] },
  { id: "muse", label: "Muse Code", driver: "muse", commands: ["muse"] },
];

const ALLOWLISTED_NPM_PACKAGES = new Map<string, string>(
  KNOWN_CLIS.filter((c) => c.npmPackage).map((c) => [c.driver, c.npmPackage!]),
);

async function existsExecutable(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function searchDirectories(): string[] {
  const home = os.homedir();
  const rawPath = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const common = process.platform === "win32"
    ? [
        path.join(home, ".local", "bin"),
        path.join(home, "AppData", "Local", "hermes", "bin"),
        path.join(home, "AppData", "Roaming", "npm"),
        path.join(home, "AppData", "Local", "Programs", "Ollama"),
      ]
    : [
        path.join(home, ".local", "bin"),
        path.join(home, ".npm-global", "bin"),
        "/usr/local/bin",
        "/opt/homebrew/bin",
      ];
  return [...new Set([...rawPath, ...common])];
}

async function findCommand(commands: readonly string[], dirs: readonly string[]): Promise<string | null> {
  const exts = process.platform === "win32"
    ? ["", ".exe", ".cmd", ".ps1", ".bat"]
    : [""];
  for (const dir of dirs) {
    for (const cmd of commands) {
      for (const ext of exts) {
        const candidate = path.join(dir, `${cmd}${ext}`);
        if (await existsExecutable(candidate)) return candidate;
      }
    }
  }
  return null;
}

async function probeOllama(): Promise<{ reachable: boolean; models: string[] }> {
  try {
    const res = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(400) });
    if (!res.ok) return { reachable: false, models: [] };
    const body = (await res.json()) as { models?: Array<{ name?: unknown }> };
    const models = (body.models ?? [])
      .map((m) => (typeof m?.name === "string" ? m.name : ""))
      .filter(Boolean)
      .slice(0, 20);
    return { reachable: true, models };
  } catch {
    return { reachable: false, models: [] };
  }
}

async function probeOpenCode(): Promise<{ reachable: boolean }> {
  try {
    const res = await fetch("http://127.0.0.1:4096/global/health", { signal: AbortSignal.timeout(400) });
    return { reachable: res.ok };
  } catch {
    return { reachable: false };
  }
}

export async function detectHostProviders(): Promise<ProviderDetectionResult> {
  const dirs = searchDirectories();
  const [clis, ollama, opencode] = await Promise.all([
    Promise.all(
      KNOWN_CLIS.map(async (entry) => {
        const found = await findCommand(entry.commands, dirs);
        return {
          id: entry.id,
          label: entry.label,
          driver: entry.driver,
          installed: Boolean(found),
          path: found,
          ...(entry.npmPackage ? { npmPackage: entry.npmPackage } : {}),
          ...(entry.installHint ? { installHint: entry.installHint } : {}),
        };
      }),
    ),
    probeOllama(),
    probeOpenCode(),
  ]);
  return { clis, localServers: { ollama, opencode } };
}

export async function installAllowlistedProviderCli(driver: string): Promise<{ ok: true; package: string; path: string | null }> {
  const pkg = ALLOWLISTED_NPM_PACKAGES.get(driver);
  if (!pkg) {
    throw Object.assign(new Error("One-click install is not supported for this driver."), { status: 400 });
  }
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  await execFileAsync(npmBin, ["install", "-g", pkg], {
    shell: process.platform === "win32",
    timeout: 120_000,
    windowsHide: true,
  });
  const detected = await detectHostProviders();
  const cli = detected.clis.find((entry) => entry.driver === driver);
  return { ok: true, package: pkg, path: cli?.path ?? null };
}

export function createProviderRoutes({
  send,
  readBody,
  requireJson,
}: {
  send: SendFn;
  readBody?: (req: IncomingMessage, limit?: number) => Promise<any>;
  requireJson?: (req: IncomingMessage) => void;
}) {
  const r = createRouter();

  r.get("/api/providers/detect", async (ctx) => {
    const detected = await detectHostProviders();
    send(ctx.res, 200, detected, { "cache-control": "no-store" });
  });

  r.post("/api/providers/install", async (ctx) => {
    try {
      requireJson?.(ctx.req);
      const body = (readBody ? await readBody(ctx.req, 16 * 1024) : {}) as { driver?: unknown };
      const driver = typeof body?.driver === "string" ? body.driver.trim() : "";
      if (!driver || !ALLOWLISTED_NPM_PACKAGES.has(driver)) {
        return send(ctx.res, 400, { error: "Unsupported or manual-only provider CLI." });
      }
      const result = await installAllowlistedProviderCli(driver);
      send(ctx.res, 200, result, { "cache-control": "no-store" });
    } catch (error) {
      const status = Number((error as { status?: number }).status) || 500;
      send(ctx.res, status, { error: error instanceof Error ? error.message : "Install failed." });
    }
  });

  return r;
}
