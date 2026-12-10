import { execFile, spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants, existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { EngineModelSelection, EngineProvider, EngineProviderModel, EngineSettings } from "./types.mts";

const execFileAsync = promisify(execFile);

const CODEX_CAPABILITIES: EngineProviderModel["capabilities"] = {
  optionDescriptors: [
    {
      id: "reasoningEffort",
      label: "Reasoning",
      type: "select",
      options: [
        { id: "low", label: "Low", isDefault: true },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
        { id: "xhigh", label: "Extra High" },
        { id: "max", label: "Max" },
        { id: "ultra", label: "Ultra" },
      ],
      currentValue: "low",
    },
    {
      id: "serviceTier",
      label: "Service Tier",
      type: "select",
      options: [
        { id: "default", label: "Standard", isDefault: true },
        { id: "priority", label: "Fast", description: "2x speed, increased usage" },
      ],
      currentValue: "default",
    },
  ],
};

const CLAUDE_CAPABILITIES: EngineProviderModel["capabilities"] = {
  optionDescriptors: [
    {
      id: "effort",
      label: "Reasoning",
      type: "select",
      options: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium", isDefault: true },
        { id: "high", label: "High" },
        { id: "xhigh", label: "Extra High" },
        { id: "max", label: "Max" },
        { id: "ultrathink", label: "Ultrathink" },
      ],
    },
    { id: "ultracode", label: "Ultracode", type: "boolean" },
    { id: "fastMode", label: "Fast Mode", type: "boolean" },
  ],
};

const OPENCODE_CAPABILITIES: EngineProviderModel["capabilities"] = {
  optionDescriptors: [
    {
      id: "agent",
      label: "Agent",
      type: "select",
      options: [
        { id: "build", label: "Build", isDefault: true },
        { id: "plan", label: "Plan" },
      ],
      currentValue: "build",
    },
  ],
};

const FALLBACK_MODELS: Record<string, EngineProviderModel[]> = {
  codex: [
    { slug: "gpt-6.2-sol", name: "GPT-6.2-Sol", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-6.2-astra", name: "GPT-6.2-Astra", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-6.1-terra", name: "GPT-6.1 Terra", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-6.1-sol", name: "GPT-6.1-Sol", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-6-astra", name: "GPT-6-Astra", isDefault: true, capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-6-sol", name: "GPT-6-Sol", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-6-luna", name: "GPT-6-Luna", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-5.6-sol", name: "GPT-5.6-Sol", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-5.6-terra", name: "GPT-5.6-Terra", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-5.6-luna", name: "GPT-5.6-Luna", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-5.5", name: "GPT-5.5", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-5.4", name: "GPT-5.4", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-5.3-codex", name: "GPT-5.3 Codex", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-5.2-codex", name: "GPT-5.2 Codex", capabilities: CODEX_CAPABILITIES },
    { slug: "gpt-5.1-codex-mini", name: "GPT-5.1 Codex Mini", capabilities: CODEX_CAPABILITIES },
    { slug: "o3", name: "o3", capabilities: CODEX_CAPABILITIES },
    { slug: "o4-mini", name: "o4-mini", capabilities: CODEX_CAPABILITIES },
  ],
  claudeAgent: [
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isDefault: true, capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-fable-5-2", name: "Claude Fable 5.2", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-fable-5-1", name: "Claude Fable 5.1", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-fable-5", name: "Claude Fable 5", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-opus-5", name: "Claude Opus 5", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-opus-4-8", name: "Claude Opus 4.8", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-opus-4-7", name: "Claude Opus 4.7", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-opus-4-6", name: "Claude Opus 4.6", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-opus-4-5", name: "Claude Opus 4.5", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-sonnet-5", name: "Claude Sonnet 5", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", capabilities: CLAUDE_CAPABILITIES },
    { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5", capabilities: CLAUDE_CAPABILITIES },
  ],
  opencode: [
    { slug: "opencode/big-pickle", name: "Big Pickle", isDefault: true, subProvider: "OpenCode", capabilities: OPENCODE_CAPABILITIES },
    { slug: "anthropic/claude-sonnet-4-6", name: "Claude Sonnet 4.6", subProvider: "Anthropic", capabilities: OPENCODE_CAPABILITIES },
    { slug: "openai/gpt-5.3-codex", name: "GPT-5.3 Codex", subProvider: "OpenAI", capabilities: OPENCODE_CAPABILITIES },
    { slug: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", subProvider: "Google", capabilities: OPENCODE_CAPABILITIES },
  ],
  acpRegistry: [
    { slug: "default", name: "Default Agent Model", isDefault: true },
  ],
  antigravity: [
    { slug: "gemini-2.5-pro", name: "Gemini 2.5 Pro", isDefault: true },
    { slug: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
    { slug: "gemini-2.5-flash-lite", name: "Gemini 2.5 Flash-Lite" },
    { slug: "gemini-3-pro-preview", name: "Gemini 3 Pro Preview" },
    { slug: "gemini-3-flash-preview", name: "Gemini 3 Flash Preview" },
    { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
    { slug: "claude-opus-4-6", name: "Claude Opus 4.6" },
  ],
  cursor: [
    { slug: "grok-code-fast-1", name: "Grok Code Fast", isDefault: true },
    { slug: "grok-4", name: "Grok 4" },
    { slug: "grok-4-fast", name: "Grok 4 Fast" },
    { slug: "auto", name: "Auto" },
    { slug: "claude-4.5-sonnet", name: "Claude 4.5 Sonnet" },
    { slug: "gpt-5", name: "GPT-5" },
  ],
  pi: [
    { slug: "default", name: "Pi Default", isDefault: true },
    { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", subProvider: "Anthropic" },
    { slug: "gpt-5.3-codex", name: "GPT-5.3 Codex", subProvider: "OpenAI" },
    { slug: "gemini-2.5-pro", name: "Gemini 2.5 Pro", subProvider: "Google" },
  ],
  kiro: [
    { slug: "default", name: "Kiro Default", isDefault: true },
    { slug: "claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
    { slug: "claude-opus-4.5", name: "Claude Opus 4.5" },
    { slug: "claude-haiku-4.5", name: "Claude Haiku 4.5" },
  ],
  fx: [{ slug: "default", name: "fx Default", isDefault: true }],
  muse: [{ slug: "default", name: "Muse Default", isDefault: true }],
};

const TEXT_GENERATOR_DEFAULT_MODELS: Array<{ match: RegExp; models: EngineProviderModel[] }> = [
  {
    match: /api\.openai\.com/i,
    models: [
      { slug: "gpt-5.2", name: "GPT-5.2", isDefault: true },
      { slug: "gpt-4.1", name: "GPT-4.1" },
      { slug: "o4-mini", name: "o4-mini" },
      { slug: "gpt-4o-mini", name: "GPT-4o mini" },
    ],
  },
  {
    match: /api\.anthropic\.com/i,
    models: [
      { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", isDefault: true },
      { slug: "claude-opus-4-6", name: "Claude Opus 4.6" },
      { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
    ],
  },
  {
    match: /openrouter\.ai/i,
    models: [
      { slug: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", isDefault: true, subProvider: "Anthropic" },
      { slug: "openai/gpt-5", name: "GPT-5", subProvider: "OpenAI" },
      { slug: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", subProvider: "Google" },
      { slug: "deepseek/deepseek-r1", name: "DeepSeek R1", subProvider: "DeepSeek" },
      { slug: "qwen/qwen3-coder", name: "Qwen 3 Coder", subProvider: "Qwen" },
    ],
  },
  {
    match: /generativelanguage\.googleapis\.com/i,
    models: [
      { slug: "gemini-2.5-pro", name: "Gemini 2.5 Pro", isDefault: true },
      { slug: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
    ],
  },
  {
    match: /api\.x\.ai/i,
    models: [
      { slug: "grok-4", name: "Grok 4", isDefault: true },
      { slug: "grok-code-fast-1", name: "Grok Code Fast" },
    ],
  },
  {
    match: /api\.groq\.com/i,
    models: [
      { slug: "llama-3.3-70b-versatile", name: "Llama 3.3 70B", isDefault: true },
      { slug: "qwen/qwen3-32b", name: "Qwen 3 32B" },
    ],
  },
  {
    match: /api\.deepseek\.com/i,
    models: [
      { slug: "deepseek-chat", name: "DeepSeek V3", isDefault: true },
      { slug: "deepseek-reasoner", name: "DeepSeek R1" },
    ],
  },
  {
    match: /api\.mistral\.ai/i,
    models: [
      { slug: "mistral-large-latest", name: "Mistral Large", isDefault: true },
      { slug: "codestral-latest", name: "Codestral" },
    ],
  },
  {
    match: /api\.perplexity\.ai/i,
    models: [
      { slug: "sonar-pro", name: "Sonar Pro", isDefault: true },
      { slug: "sonar-reasoning-pro", name: "Sonar Reasoning Pro" },
    ],
  },
];

const BUILTIN_RUNTIME_DEFS: Array<{
  instanceId: string;
  driver: string;
  displayName: string;
  commands: string[];
  defaultEnabled: boolean;
}> = [
  { instanceId: "codex", driver: "codex", displayName: "Codex", commands: ["codex"], defaultEnabled: true },
  { instanceId: "claudeAgent", driver: "claudeAgent", displayName: "Claude", commands: ["claude"], defaultEnabled: true },
  { instanceId: "opencode", driver: "opencode", displayName: "OpenCode", commands: ["opencode"], defaultEnabled: true },
  { instanceId: "cursor", driver: "cursor", displayName: "Grok Build", commands: ["cursor-agent", "cursor"], defaultEnabled: false },
  { instanceId: "antigravity", driver: "antigravity", displayName: "Antigravity", commands: ["gemini"], defaultEnabled: false },
  { instanceId: "pi", driver: "pi", displayName: "Pi", commands: ["pi"], defaultEnabled: false },
  { instanceId: "kiro", driver: "kiro", displayName: "Kiro", commands: ["kiro-cli", "kiro"], defaultEnabled: false },
  { instanceId: "fx", driver: "fx", displayName: "fx", commands: ["fx"], defaultEnabled: false },
  { instanceId: "muse", driver: "muse", displayName: "Muse Code", commands: ["muse"], defaultEnabled: false },
];

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

function resolveCliSpawn(bin: string, args: string[]): { cmd: string; args: string[]; useShell: boolean } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(bin)) {
    try {
      const content = readFileSync(bin, "utf8");
      const dp0 = path.dirname(bin);
      const exeMatch = /"%dp0%\\([^"]+\.exe)"/i.exec(content);
      if (exeMatch?.[1]) {
        const resolved = path.join(dp0, exeMatch[1]);
        if (existsSync(resolved)) return { cmd: resolved, args, useShell: false };
      }
      const jsMatch = /node(?:\.exe)?"\s+"%dp0%\\([^"]+\.(?:cjs|mjs|js))"/i.exec(content);
      if (jsMatch?.[1]) {
        const resolvedJs = path.join(dp0, jsMatch[1]);
        if (existsSync(resolvedJs)) return { cmd: process.execPath, args: [resolvedJs, ...args], useShell: false };
      }
    } catch {
      // fall through
    }
    return { cmd: bin, args, useShell: true };
  }
  return { cmd: bin, args, useShell: false };
}
function searchDirs(): string[] {
  const home = os.homedir();
  const raw = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const extra = process.platform === "win32"
    ? [
        path.join(home, ".local", "bin"),
        path.join(home, "AppData", "Local", "hermes", "bin"),
        path.join(home, "AppData", "Roaming", "npm"),
        path.join(home, "AppData", "Local", "Programs", "Ollama"),
      ]
    : [path.join(home, ".local", "bin"), path.join(home, ".npm-global", "bin"), "/usr/local/bin", "/opt/homebrew/bin"];
  return [...new Set([...raw, ...extra])];
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function findCliExecutable(commands: string[], explicit?: string): Promise<string | null> {
  if (explicit && (await isExecutable(explicit))) return explicit;
  const dirs = searchDirs();
  // Prefer Windows native executables / batch shims over extensionless POSIX shell scripts created by npm
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of dirs) {
    for (const cmd of commands) {
      for (const ext of exts) {
        const candidate = path.join(dir, `${cmd}${ext}`);
        if (await isExecutable(candidate)) return candidate;
      }
    }
  }
  return null;
}

const modelCache = new Map<string, { at: number; models: EngineProviderModel[] }>();

function titleCaseProvider(raw: string): string {
  const map: Record<string, string> = {
    opencode: "OpenCode",
    groq: "Groq",
    openai: "OpenAI",
    anthropic: "Anthropic",
    google: "Google",
    deepseek: "DeepSeek",
    xai: "xAI",
    mistral: "Mistral",
    openrouter: "OpenRouter",
    perplexity: "Perplexity",
  };
  return map[raw.toLowerCase()] ?? (raw.charAt(0).toUpperCase() + raw.slice(1));
}

function formatOpenCodeModelName(rawName: string): string {
  return rawName
    .split("/")
    .pop()!
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\bGpt\b/g, "GPT")
    .replace(/\bVl\b/g, "VL")
    .replace(/\bOss\b/g, "OSS")
    .replace(/\bAllam\b/g, "ALLaM")
    .replace(/\bDeepseek\b/g, "DeepSeek");
}

async function discoverOpenCodeModels(bin: string): Promise<EngineProviderModel[]> {
  const cached = modelCache.get("opencode");
  if (cached && Date.now() - cached.at < 120_000) return cached.models;
  const seen = new Map<string, EngineProviderModel>();
  const addSlug = (slug: string, isDefault = false) => {
    const trimmed = slug.trim();
    if (!trimmed || !trimmed.includes("/") || seen.has(trimmed)) return;
    const [subProviderRaw, ...rest] = trimmed.split("/");
    const tail = rest.join("/") || trimmed;
    seen.set(trimmed, {
      slug: trimmed,
      name: formatOpenCodeModelName(tail),
      subProvider: titleCaseProvider(subProviderRaw),
      ...(isDefault ? { isDefault: true } : {}),
      capabilities: OPENCODE_CAPABILITIES,
    });
  };
  try {
    const resolved = resolveCliSpawn(bin, ["models"]);
    const { stdout } = await execFileAsync(resolved.cmd, resolved.args, { shell: resolved.useShell, timeout: 8000, windowsHide: true });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && l.includes("/"));
    lines.slice(0, 120).forEach((slug, i) => addSlug(slug, i === 0));
  } catch {
    // ignore CLI failure and merge config / fallback below
  }
  try {
    const cfgRaw = await fs.readFile(path.join(os.homedir(), ".config", "opencode", "opencode.json"), "utf8");
    const cfg = JSON.parse(cfgRaw) as { model?: string; small_model?: string; provider?: Record<string, { models?: Record<string, unknown> }> };
    if (typeof cfg.model === "string") addSlug(cfg.model, seen.size === 0);
    if (typeof cfg.small_model === "string") addSlug(cfg.small_model, false);
    if (cfg.provider && typeof cfg.provider === "object") {
      for (const [provKey, provVal] of Object.entries(cfg.provider)) {
        if (provVal?.models && typeof provVal.models === "object") {
          for (const modelKey of Object.keys(provVal.models)) {
            addSlug(modelKey.includes("/") ? modelKey : `${provKey}/${modelKey}`, seen.size === 0);
          }
        }
      }
    }
  } catch {
    // no local opencode.json
  }
  if (seen.size > 0) {
    const models = [...seen.values()];
    modelCache.set("opencode", { at: Date.now(), models });
    return models;
  }
  return FALLBACK_MODELS.opencode;
}

async function discoverCodexModels(): Promise<EngineProviderModel[]> {
  const cached = modelCache.get("codex");
  if (cached && Date.now() - cached.at < 120_000) return cached.models;
  const merged = new Map<string, EngineProviderModel>();
  for (const m of FALLBACK_MODELS.codex) merged.set(m.slug, m);

  try {
    const cachePath = path.join(os.homedir(), ".codex", "models_cache.json");
    const raw = await fs.readFile(cachePath, "utf8");
    const parsed = JSON.parse(raw) as {
      models?: Array<{
        slug?: string;
        display_name?: string;
        default_reasoning_level?: string;
        supported_reasoning_levels?: Array<{ effort?: string }>;
      }>;
    };
    if (Array.isArray(parsed.models)) {
      for (const m of parsed.models) {
        const slug = String(m.slug ?? "").trim();
        if (!slug) continue;
        const existing = merged.get(slug);
        merged.set(slug, {
          ...(existing ?? {}),
          slug,
          name: String(m.display_name ?? existing?.name ?? slug),
          capabilities: CODEX_CAPABILITIES,
        });
      }
    }
  } catch {
    // no ~/.codex/models_cache.json
  }

  try {
    const cfgRaw = await fs.readFile(path.join(os.homedir(), ".codex", "config.toml"), "utf8");
    const m = /^model\s*=\s*"([^"]+)"/m.exec(cfgRaw);
    if (m?.[1] && !merged.has(m[1])) {
      merged.set(m[1], { slug: m[1], name: m[1], capabilities: CODEX_CAPABILITIES });
    }
  } catch {
    // no ~/.codex/config.toml
  }

  const models = [...merged.values()];
  modelCache.set("codex", { at: Date.now(), models });
  return models;
}

async function discoverClaudeModels(): Promise<EngineProviderModel[]> {
  const cached = modelCache.get("claudeAgent");
  if (cached && Date.now() - cached.at < 120_000) return cached.models;
  const merged = new Map<string, EngineProviderModel>();
  for (const m of FALLBACK_MODELS.claudeAgent) merged.set(m.slug, m);
  try {
    const raw = await fs.readFile(path.join(os.homedir(), ".claude", "settings.json"), "utf8");
    const parsed = JSON.parse(raw) as { model?: string; availableModels?: string[] };
    for (const slug of [parsed.model, ...(Array.isArray(parsed.availableModels) ? parsed.availableModels : [])]) {
      if (typeof slug === "string" && slug.trim() && !merged.has(slug.trim())) {
        merged.set(slug.trim(), { slug: slug.trim(), name: slug.trim(), capabilities: CLAUDE_CAPABILITIES });
      }
    }
  } catch {
    // no ~/.claude/settings.json
  }
  const models = [...merged.values()];
  modelCache.set("claudeAgent", { at: Date.now(), models });
  return models;
}

async function discoverTextGenModels(id: string, entry: Record<string, unknown>): Promise<EngineProviderModel[]> {
  const cached = modelCache.get(`tg:${id}`);
  if (cached && Date.now() - cached.at < 60_000) return cached.models;
  const baseUrl = String(entry.baseUrl ?? "").replace(/\/$/, "");
  const kind = String(entry.kind ?? "openaiCompatible");
  const apiKey = String(entry.apiKey ?? "");

  if (baseUrl && kind === "openaiCompatible") {
    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
        signal: AbortSignal.timeout(2200),
      });
      if (res.ok) {
        const data = (await res.json()) as { data?: Array<{ id?: string; name?: string }>; models?: Array<{ name?: string; model?: string }> };
        const list = Array.isArray(data.data)
          ? data.data.map((m) => String(m.id ?? m.name ?? "")).filter(Boolean)
          : Array.isArray(data.models)
            ? data.models.map((m) => String(m.name ?? m.model ?? "")).filter(Boolean)
            : [];
        if (list.length > 0) {
          const models = list.slice(0, 60).map((slug, i) => ({ slug, name: slug, ...(i === 0 ? { isDefault: true } : {}) }));
          modelCache.set(`tg:${id}`, { at: Date.now(), models });
          return models;
        }
      }
    } catch {
      // use curated fallback
    }
  }

  for (const preset of TEXT_GENERATOR_DEFAULT_MODELS) {
    if (preset.match.test(baseUrl)) return preset.models;
  }
  return [{ slug: "default", name: String(entry.label ?? id), isDefault: true }];
}

export async function buildProviderCatalog(settings: EngineSettings): Promise<EngineProvider[]> {
  const now = new Date().toISOString();
  const instances = settings.providerInstances ?? {};
  const list: EngineProvider[] = [];

  for (const def of BUILTIN_RUNTIME_DEFS) {
    const inst = instances[def.instanceId];
    const instCfg = (inst?.config && typeof inst.config === "object" ? inst.config : {}) as Record<string, unknown>;
    const enabled = typeof inst?.enabled === "boolean" ? inst.enabled : typeof instCfg.enabled === "boolean" ? instCfg.enabled : def.defaultEnabled;
    const explicitBin = typeof instCfg.binaryPath === "string" ? instCfg.binaryPath : undefined;
    const cliPath = await findCliExecutable(def.commands, explicitBin);

    let models = FALLBACK_MODELS[def.driver] ?? [{ slug: "default", name: def.displayName, isDefault: true }];
    if (enabled && def.driver === "codex") {
      models = await discoverCodexModels();
    } else if (enabled && def.driver === "claudeAgent") {
      models = await discoverClaudeModels();
    } else if (enabled && cliPath && def.driver === "opencode") {
      models = await discoverOpenCodeModels(cliPath);
    }

    const installed = Boolean(cliPath);
    const status: EngineProvider["status"] = !enabled
      ? "disabled"
      : installed
        ? "ready"
        : "unavailable";
    const message = !enabled
      ? `${def.displayName} is disabled in Pixza Engine settings.`
      : installed
        ? `Ready (${path.basename(cliPath!)})`
        : `${def.displayName} CLI is not installed on PATH.`;

    list.push({
      instanceId: def.instanceId,
      driver: def.driver,
      displayName: (typeof inst?.displayName === "string" && inst.displayName) || def.displayName,
      enabled,
      installed,
      version: null,
      status,
      message,
      checkedAt: now,
      showInteractionModeToggle: def.driver === "codex" || def.driver === "claudeAgent",
      reportsContextWindow: true,
      models,
      skills: [],
    });
  }

  // Auto-surface installed Hermes Agent CLI if user hasn't explicitly configured or removed it
  const catalogInstances: Record<string, (typeof instances)[string]> = { ...instances };
  if (!catalogInstances.hermes_agent) {
    const hermesBin = await findCliExecutable(["hermes"]);
    if (hermesBin) {
      catalogInstances.hermes_agent = {
        driver: "acpRegistry",
        displayName: "Hermes Agent",
        enabled: true,
        config: { source: "local", commandPath: hermesBin, commandArgs: ["acp"] },
      };
    }
  }

  // Custom / ACP instances (e.g. hermes_agent or user-added ACP agents)
  const builtinIds = new Set(BUILTIN_RUNTIME_DEFS.map((d) => d.instanceId));
  for (const [instanceId, raw] of Object.entries(catalogInstances)) {
    if (builtinIds.has(instanceId) || !raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const driver = String(rec.driver ?? "acpRegistry");
    const displayName = String(rec.displayName ?? instanceId);
    const cfg = (rec.config && typeof rec.config === "object" ? rec.config : {}) as Record<string, unknown>;
    const enabled = rec.enabled !== false && cfg.enabled !== false;
    const cmd = String(cfg.commandPath ?? cfg.binaryPath ?? "").trim();
    const found = cmd ? await findCliExecutable([cmd], cmd) : null;
    const ready = enabled && (cfg.source === "registry" || Boolean(found));
    list.push({
      instanceId,
      driver,
      displayName,
      enabled,
      installed: Boolean(found || cfg.source === "registry"),
      version: null,
      status: !enabled ? "disabled" : ready ? "ready" : "unavailable",
      message: !enabled
        ? `${displayName} is disabled.`
        : ready
          ? `Ready (${found ? path.basename(found) : "ACP Registry"})`
          : `Executable '${cmd || displayName}' not found.`,
      checkedAt: now,
      models: FALLBACK_MODELS[driver] ?? [{ slug: "default", name: displayName, isDefault: true }],
      skills: [],
    });
  }

  // Direct API / Text Generators (OpenAI, Anthropic, OpenRouter, Gemini, xAI, Groq, DeepSeek, Ollama, LM Studio)
  for (const [tgId, raw] of Object.entries(settings.textGenerators ?? {})) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const enabled = entry.enabled !== false;
    const label = String(entry.label ?? tgId);
    const models = enabled ? await discoverTextGenModels(tgId, entry) : [];
    list.push({
      instanceId: tgId,
      driver: String(entry.kind ?? "openaiCompatible"),
      displayName: label,
      enabled,
      installed: true,
      version: null,
      status: enabled ? "ready" : "disabled",
      message: enabled ? `${String(entry.baseUrl ?? "API")}` : `${label} is disabled.`,
      checkedAt: now,
      models,
      skills: [],
    });
  }

  return list;
}

export type TurnRunCallbacks = {
  onDelta: (text: string) => void;
  onStatus?: (status: string) => void;
};

export type ActiveTurnHandle = {
  abort: () => void;
  done: Promise<{ assistantText: string; providerSessionId: string | null }>;
};

function resolveTurnTarget(selection: EngineModelSelection | null | undefined, settings: EngineSettings) {
  const instanceId = selection?.instanceId || "claudeAgent";
  const tg = settings.textGenerators?.[instanceId] as Record<string, unknown> | undefined;
  if (tg) {
    return {
      mode: String(tg.kind ?? "openaiCompatible") as "openaiCompatible" | "anthropic",
      instanceId,
      model: selection?.model || "",
      config: tg,
    };
  }
  const inst = settings.providerInstances?.[instanceId] as Record<string, unknown> | undefined;
  const driver = String(inst?.driver ?? instanceId);
  return {
    mode: "cli" as const,
    driver,
    instanceId,
    model: selection?.model || "",
    config: (inst?.config && typeof inst.config === "object" ? inst.config : {}) as Record<string, unknown>,
  };
}

export function startNativeTurn({
  prompt,
  history,
  cwd,
  selection,
  settings,
  providerSessionId,
  runtimeMode,
  callbacks,
}: {
  prompt: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  cwd: string;
  selection: EngineModelSelection | null | undefined;
  settings: EngineSettings;
  providerSessionId?: string | null;
  runtimeMode?: string;
  callbacks: TurnRunCallbacks;
}): ActiveTurnHandle {
  const target = resolveTurnTarget(selection, settings);
  const controller = new AbortController();
  let child: ChildProcess | null = null;
  let aborted = false;

  const abort = () => {
    aborted = true;
    controller.abort();
    if (child && !child.killed) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
  };

  const done = (async (): Promise<{ assistantText: string; providerSessionId: string | null }> => {
    if (target.mode === "openaiCompatible" || target.mode === "anthropic") {
      return await runHttpApiTurn({
        kind: target.mode,
        model: target.model || "default",
        config: target.config,
        history,
        prompt,
        signal: controller.signal,
        onDelta: callbacks.onDelta,
      });
    }

    const def = BUILTIN_RUNTIME_DEFS.find((d) => d.driver === target.driver || d.instanceId === target.instanceId);
    const explicit = typeof target.config.binaryPath === "string"
      ? target.config.binaryPath
      : typeof target.config.commandPath === "string"
        ? target.config.commandPath
        : undefined;
    const bin = await findCliExecutable(def?.commands ?? (explicit ? [explicit] : target.driver ? [target.driver] : [target.instanceId]), explicit);
    if (!bin) {
      throw new Error(`Provider CLI for '${target.instanceId}' is not installed or not on PATH.`);
    }

    if (target.driver === "claudeAgent") {
      return await runClaudeCliTurn({
        bin,
        prompt,
        cwd,
        model: target.model,
        providerSessionId,
        runtimeMode,
        signal: controller.signal,
        setChild: (c) => { child = c; },
        onDelta: callbacks.onDelta,
        onStatus: callbacks.onStatus,
      });
    }

    if (target.driver === "codex") {
      return await runCodexCliTurn({
        bin,
        prompt,
        cwd,
        model: target.model,
        providerSessionId,
        signal: controller.signal,
        setChild: (c) => { child = c; },
        onDelta: callbacks.onDelta,
        onStatus: callbacks.onStatus,
      });
    }

    if (target.driver === "opencode") {
      return await runOpenCodeCliTurn({
        bin,
        prompt,
        cwd,
        model: target.model,
        providerSessionId,
        runtimeMode,
        signal: controller.signal,
        setChild: (c) => { child = c; },
        onDelta: callbacks.onDelta,
        onStatus: callbacks.onStatus,
      });
    }

    if (target.driver === "acpRegistry") {
      const args = Array.isArray(target.config.commandArgs)
        ? (target.config.commandArgs as unknown[]).map(String)
        : ["acp"];
      return await runAcpTurn({
        bin,
        args,
        prompt,
        cwd,
        signal: controller.signal,
        setChild: (c) => { child = c; },
        onDelta: callbacks.onDelta,
      });
    }

    // Generic fallback for gemini / pi / kiro / cursor / fx / muse
    return await runGenericCliTurn({
      bin,
      args: [prompt],
      cwd,
      signal: controller.signal,
      setChild: (c) => { child = c; },
      onDelta: callbacks.onDelta,
    });
  })().catch((err) => {
    if (aborted) throw new Error("Turn stopped by user.");
    throw err;
  });

  return { abort, done };
}

async function runHttpApiTurn({
  kind,
  model,
  config,
  history,
  prompt,
  signal,
  onDelta,
}: {
  kind: "openaiCompatible" | "anthropic";
  model: string;
  config: Record<string, unknown>;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  prompt: string;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<{ assistantText: string; providerSessionId: null }> {
  const baseUrl = String(config.baseUrl ?? "").replace(/\/$/, "");
  const apiKey = String(config.apiKey ?? "");
  const messages = [...history.slice(-24), { role: "user" as const, content: prompt }];

  if (kind === "anthropic") {
    const endpoint = baseUrl.endsWith("/v1/messages") ? baseUrl : baseUrl.endsWith("/v1") ? `${baseUrl}/messages` : `${baseUrl}/v1/messages`;
    const res = await fetch(endpoint, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(apiKey ? { "x-api-key": apiKey } : {}),
      },
      body: JSON.stringify({ model, max_tokens: 4096, stream: true, messages }),
    });
    if (!res.ok) throw new Error(`Anthropic API HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    let full = "";
    await readSseJson(res.body, signal, (ev) => {
      if (ev?.type === "content_block_delta" && typeof ev.delta?.text === "string") {
        full += ev.delta.text;
        onDelta(full);
      }
    });
    return { assistantText: full, providerSessionId: null };
  }

  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const res = await fetch(endpoint, {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({ model, stream: true, messages }),
  });
  if (!res.ok) throw new Error(`API HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  let full = "";
  await readSseJson(res.body, signal, (ev) => {
    const delta = ev?.choices?.[0]?.delta?.content;
    if (typeof delta === "string" && delta.length > 0) {
      full += delta;
      onDelta(full);
    }
  });
  return { assistantText: full, providerSessionId: null };
}

async function readSseJson(body: ReadableStream<Uint8Array> | null, signal: AbortSignal, onEvent: (ev: any) => void) {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          onEvent(JSON.parse(payload));
        } catch {
          // ignore keepalive/malformed chunk
        }
      }
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

async function runClaudeCliTurn({
  bin,
  prompt,
  cwd,
  model,
  providerSessionId,
  runtimeMode,
  signal,
  setChild,
  onDelta,
  onStatus,
}: {
  bin: string;
  prompt: string;
  cwd: string;
  model: string;
  providerSessionId?: string | null;
  runtimeMode?: string;
  signal: AbortSignal;
  setChild: (c: ChildProcess) => void;
  onDelta: (text: string) => void;
  onStatus?: (status: string) => void;
}): Promise<{ assistantText: string; providerSessionId: string | null }> {
  const args = ["-p", prompt, "--output-format", "stream-json", "--verbose"];
  if (model && model !== "default") args.push("--model", model);
  if (runtimeMode === "auto" || runtimeMode === "full") args.push("--permission-mode", "bypassPermissions");
  if (providerSessionId) args.push("--resume", providerSessionId);

  let text = "";
  let sessionId: string | null = providerSessionId ?? null;
  const stderrChunks: string[] = [];

  await spawnLineProcess(bin, args, cwd, signal, setChild, (line) => {
    try {
      const ev = JSON.parse(line);
      if (typeof ev.session_id === "string") sessionId = ev.session_id;
      if (ev.type === "assistant" && Array.isArray(ev.message?.content)) {
        for (const c of ev.message.content) {
          if (c?.type === "tool_use" && typeof c.name === "string") onStatus?.(c.name);
        }
        const parts = ev.message.content.filter((c: any) => c?.type === "text").map((c: any) => String(c.text ?? "")).join("");
        if (parts) {
          text = parts;
          onDelta(text);
        }
      } else if (ev.type === "result" && typeof ev.result === "string" && !text) {
        text = ev.result;
        onDelta(text);
      }
    } catch {
      // plain line
    }
  }, (errLine) => stderrChunks.push(errLine));

  if (!text && stderrChunks.length > 0) throw new Error(stderrChunks.slice(-4).join("\n"));
  return { assistantText: text || "(Completed)", providerSessionId: sessionId };
}

async function runCodexCliTurn({
  bin,
  prompt,
  cwd,
  model,
  providerSessionId,
  signal,
  setChild,
  onDelta,
  onStatus,
}: {
  bin: string;
  prompt: string;
  cwd: string;
  model: string;
  providerSessionId?: string | null;
  signal: AbortSignal;
  setChild: (c: ChildProcess) => void;
  onDelta: (text: string) => void;
  onStatus?: (status: string) => void;
}): Promise<{ assistantText: string; providerSessionId: string | null }> {
  const args = providerSessionId
    ? ["exec", "resume", "--json", "--skip-git-repo-check", ...(model && model !== "default" ? ["--model", model] : []), providerSessionId, prompt]
    : ["exec", "--json", "--skip-git-repo-check", "--full-auto", ...(model && model !== "default" ? ["--model", model] : []), prompt];

  let text = "";
  let threadId: string | null = providerSessionId ?? null;
  const stderrChunks: string[] = [];

  await spawnLineProcess(bin, args, cwd, signal, setChild, (line) => {
    try {
      const ev = JSON.parse(line);
      if (ev.type === "thread.started" && typeof ev.thread_id === "string") threadId = ev.thread_id;
      if ((ev.type === "item.started" || ev.type === "item.updated") && ev.item?.type && ev.item.type !== "agent_message") {
        onStatus?.(String(ev.item.tool || ev.item.name || ev.item.type));
      }
      if ((ev.type === "item.completed" || ev.type === "item.updated") && ev.item?.type === "agent_message" && typeof ev.item?.text === "string") {
        text = ev.item.text;
        onDelta(text);
      } else if (ev.type === "response.output_text.delta" && typeof ev.delta === "string") {
        text += ev.delta;
        onDelta(text);
      }
    } catch {
      // ignore non-json
    }
  }, (errLine) => stderrChunks.push(errLine));

  if (!text && stderrChunks.length > 0) throw new Error(stderrChunks.slice(-4).join("\n"));
  return { assistantText: text || "(Completed)", providerSessionId: threadId };
}

async function runOpenCodeCliTurn({
  bin,
  prompt,
  cwd,
  model,
  providerSessionId,
  runtimeMode,
  signal,
  setChild,
  onDelta,
  onStatus,
}: {
  bin: string;
  prompt: string;
  cwd: string;
  model: string;
  providerSessionId?: string | null;
  runtimeMode?: string;
  signal: AbortSignal;
  setChild: (c: ChildProcess) => void;
  onDelta: (text: string) => void;
  onStatus?: (status: string) => void;
}): Promise<{ assistantText: string; providerSessionId: string | null }> {
  const allowAuto = runtimeMode !== "approval-required";
  const args = [
    "run",
    "--format",
    "json",
    ...(allowAuto ? ["--auto"] : []),
    ...(providerSessionId ? ["-s", providerSessionId] : []),
    ...(model && model !== "default" ? ["--model", model] : []),
    prompt,
  ];
  let text = "";
  let sessionId: string | null = providerSessionId ?? null;
  const stderrChunks: string[] = [];

  await spawnLineProcess(
    bin,
    args,
    cwd,
    signal,
    setChild,
    (line) => {
      try {
        const ev = JSON.parse(line);
        const sid = ev?.sessionID ?? ev?.part?.sessionID;
        if (typeof sid === "string" && sid) sessionId = sid;
        const toolName = ev?.part?.tool ?? ev?.tool ?? ev?.name;
        if ((ev.type === "tool_use" || ev?.part?.type === "tool") && typeof toolName === "string") {
          onStatus?.(toolName);
          return;
        }
        if (ev.type === "step_start" || ev.type === "reasoning") {
          onStatus?.("reasoning");
          return;
        }
        const partText = ev?.part?.text ?? ev?.text ?? ev?.content;
        if (typeof partText === "string" && (ev.type === "text" || ev?.part?.type === "text" || !ev.type)) {
          text += partText;
          onDelta(text);
        }
      } catch {
        if (line.trim()) {
          text += (text ? "\n" : "") + stripAnsi(line);
          onDelta(text);
        }
      }
    },
    (errLine) => stderrChunks.push(errLine),
    allowAuto ? { OPENCODE_PERMISSION: '{"*":"allow"}' } : undefined,
  );

  if (!text && stderrChunks.length > 0) throw new Error(stripAnsi(stderrChunks.slice(-4).join("\n")));
  return { assistantText: text || "(Completed)", providerSessionId: sessionId };
}

async function runAcpTurn({
  bin,
  args,
  prompt,
  cwd,
  signal,
  setChild,
  onDelta,
}: {
  bin: string;
  args: string[];
  prompt: string;
  cwd: string;
  signal: AbortSignal;
  setChild: (c: ChildProcess) => void;
  onDelta: (text: string) => void;
}): Promise<{ assistantText: string; providerSessionId: string | null }> {
  return await new Promise((resolve, reject) => {
    const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const child = spawn(bin, args, { cwd, stdio: ["pipe", "pipe", "pipe"], shell: useShell, windowsHide: true });
    setChild(child);

    let nextId = 1;
    let buf = "";
    let text = "";
    let sessionId: string | null = null;
    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

    const sendRpc = (method: string, params: Record<string, unknown>) => {
      const id = nextId++;
      child.stdin?.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      return new Promise<any>((res, rej) => pending.set(id, { resolve: res, reject: rej }));
    };

    const onAbort = () => {
      try { child.kill(); } catch {}
      reject(new Error("Turn stopped."));
    };
    signal.addEventListener("abort", onAbort, { once: true });

    child.stdout?.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (typeof msg.id === "number" && pending.has(msg.id)) {
            const p = pending.get(msg.id)!;
            pending.delete(msg.id);
            if (msg.error) p.reject(new Error(String(msg.error.message ?? "ACP error")));
            else p.resolve(msg.result);
          } else if (msg.method === "session/update") {
            const chunkText = msg.params?.update?.content?.text ?? msg.params?.content?.text ?? msg.params?.text;
            if (typeof chunkText === "string") {
              text += chunkText;
              onDelta(text);
            }
          }
        } catch {
          // ignore non-json line
        }
      }
    });

    const stderrLines: string[] = [];
    child.stderr?.on("data", (c: Buffer) => stderrLines.push(c.toString("utf8")));
    child.on("error", (err) => {
      signal.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("exit", (code) => {
      signal.removeEventListener("abort", onAbort);
      if (text) resolve({ assistantText: text, providerSessionId: sessionId });
      else if (code !== 0) reject(new Error(stderrLines.join("").trim() || `ACP agent exited with code ${code}`));
    });

    void (async () => {
      try {
        await sendRpc("initialize", { protocolVersion: 1, clientInfo: { name: "pixza-bot", version: "0.1.40" }, clientCapabilities: {} });
        const session = await sendRpc("session/new", { cwd, mcpServers: [] });
        sessionId = String(session?.sessionId ?? "") || null;
        const result = await sendRpc("session/prompt", { sessionId, prompt: [{ type: "text", text: prompt }] });
        const finalText = text || result?.outputText || "(Completed)";
        signal.removeEventListener("abort", onAbort);
        try { child.kill(); } catch {}
        resolve({ assistantText: finalText, providerSessionId: sessionId });
      } catch (err) {
        signal.removeEventListener("abort", onAbort);
        try { child.kill(); } catch {}
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    })();
  });
}

async function runGenericCliTurn({
  bin,
  args,
  cwd,
  signal,
  setChild,
  onDelta,
}: {
  bin: string;
  args: string[];
  cwd: string;
  signal: AbortSignal;
  setChild: (c: ChildProcess) => void;
  onDelta: (text: string) => void;
}): Promise<{ assistantText: string; providerSessionId: null }> {
  let out = "";
  const errLines: string[] = [];
  await spawnLineProcess(bin, args, cwd, signal, setChild, (line) => {
    out += (out ? "\n" : "") + line;
    onDelta(out);
  }, (err) => errLines.push(err));
  if (!out && errLines.length > 0) throw new Error(errLines.slice(-4).join("\n"));
  return { assistantText: out || "(Completed)", providerSessionId: null };
}

function spawnLineProcess(
  bin: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  setChild: (c: ChildProcess) => void,
  onLine: (line: string) => void,
  onStderr: (line: string) => void,
  extraEnv?: NodeJS.ProcessEnv,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const resolved = resolveCliSpawn(bin, args);
    const child = spawn(resolved.cmd, resolved.args, {
      cwd,
      env: { ...process.env, NO_COLOR: "1", ...(extraEnv ?? {}) },
      stdio: ["ignore", "pipe", "pipe"],
      shell: resolved.useShell,
      windowsHide: true,
    });
    setChild(child);

    let buf = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const l of lines) onLine(l);
    });
    const stderrBuf: string[] = [];
    child.stderr?.on("data", (chunk: Buffer) => {
      const s = stripAnsi(chunk.toString("utf8")).trim();
      if (s) {
        stderrBuf.push(s);
        onStderr(s);
      }
    });

    const onAbort = () => {
      try { child.kill(); } catch {}
      reject(new Error("Turn stopped."));
    };
    signal.addEventListener("abort", onAbort, { once: true });

    child.on("error", (err) => {
      signal.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("exit", (code) => {
      signal.removeEventListener("abort", onAbort);
      if (buf.trim()) onLine(buf);
      if (code && code !== 0) {
        const msg = stderrBuf.slice(-4).join("\n").trim();
        reject(new Error(msg || `Process exited with code ${code}`));
      } else {
        resolve();
      }
    });
  });
}
