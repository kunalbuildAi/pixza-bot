# Technical Specification: Pixza Bot Commercial Edition (Marketplace, Browser & OpenBot-Parity Core)

- **Product Name:** **Pixza Bot**
- **Base Repository:** `swk-tools/threebot` (`MIT`) + `pingdotgg/t3code` (`MIT`)
- **Clean-Room Analysis Tooling:** `morluto/rea` (`rea-agents`, `MIT`)
- **Target License:** `MIT` (100% clean-room implementation; zero PolyForm/OpenBot source code or binary assets)

---

## 1. Architecture Overview

Extend Pixza Bot's existing **React 19 SPA (`web/`) ↔ Node Gateway (`server/`) ↔ T3 Code (`t3 serve :3773`)** architecture without breaking upstream T3 Code compatibility:

```text
┌───────────────────────────┐      ┌─────────────────────────────────────┐
│ Chrome Extension (MV3)    │      │ Web / PWA / Desktop App (web/)      │
│ - Side-panel Bot chat     │      │ - Marketplace (Agents/Plugins/Skills)│
│ - Active tab DOM/context  │      │ - Browser Workspace (multi-tab)     │
│ - Per-origin permissions  │      │ - Task Queue, Failover, Channels UI │
└─────────────┬─────────────┘      └──────────────────┬──────────────────┘
              │ WS /api/browser-ext/ws                │ HTTP + SSE + WS
              └───────────────────┬───────────────────┘
                                  ▼
                   ┌──────────────────────────────┐
                   │ Pixza Bot Gateway (server/)  │
                   │ - Marketplace Registry & Sync│
                   │ - Browser Bridge & Preview   │
                   │ - Model Failover Engine      │
                   │ - Channel Adapters (WhatsApp)│
                   │ - Task Queue & Audit (SQLite)│
                   │ - Vault & MCP Token Broker   │
                   └──────────────┬───────────────┘
                                  │ WS + HTTP (Bearer) + MCP
                                  ▼
                   ┌──────────────────────────────┐
                   │ T3 Code Server (:3773)       │
                   │ - Claude, Codex, OpenCode,   │
                   │   Hermes (ACP), Antigravity, │
                   │   Grok, Pi, Local Models     │
                   │ - Headless Server Browser    │
                   └──────────────────────────────┘
```

---

## 2. Clean-Room Reverse-Engineering Pipeline With REA (`morluto/rea`)

### 2.1 Setup (Isolated From Target Binaries)
Run REA as a local MCP server or one-off CLI from a trusted working directory:

```json
{
  "mcpServers": {
    "rea": {
      "command": "npx",
      "args": ["-y", "rea-agents@7.0.0", "mcp"]
    }
  }
}
```

Or run single-command CLI inspections:
```sh
npx rea-agents@latest inspect-desktop-application "<path-to-target-install>" --json
```

### 2.2 Clean-Room Rules & 4-Step Workflow
1. **Behavioral Inspection Only:** Use REA (`inspect_desktop_application`, `javascript-route-inventory`, `playwright-traces`, `mcp-catalog-evaluation`) to document **what** a feature does (UI states, IPC message shapes, error states, permission prompts, plugin metadata fields) as retained Evidence.
2. **Air-Gapped Spec Extraction:** Convert REA Evidence into MIT-licensed TypeScript contracts in `shared/` and API specs in this document. Never copy code, strings, icons, or proprietary assets from PolyForm targets.
3. **Clean-Room Implementation:** Build inside `server/`, `web/`, `shared/`, and `extensions/chrome/` following Pixza Bot's existing conventions (`*.mts` server modules, `node:sqlite`, `createRouter()`, React + Zustand slices).
4. **Evidence-Backed Verification:** Write unit + integration tests (`*.test.mts`) and Playwright E2E checks (`npm run check`) validating every state transition documented in step 1.

---

## 3. Subsystem Specifications

### 3.1 Built-in Marketplace (`F1`, `I1`, `I2`, `I5`)

#### Data Model (`shared/marketplace.mts`)
```ts
export type MarketplaceKind = "agent" | "plugin" | "skill";

export type MarketplaceCategory =
  | "data-analytics"
  | "design"
  | "coding"
  | "productivity"
  | "documents"
  | "research"
  | "automation"
  | "other";

export type PluginTransportSpec =
  | { kind: "stdio"; command: string; args: string[]; envFields: EnvFieldSpec[] }
  | { kind: "http"; url: string; auth: "none" | "bearer" | "oauth" | "headers"; fields: EnvFieldSpec[] }
  | { kind: "channel"; driver: "whatsapp" | "telegram" | "slack" | "discord" };

export type EnvFieldSpec = {
  key: string;
  label: string;
  required: boolean;
  secret: boolean;
  placeholder?: string;
  helpUrl?: string;
};

export interface MarketplaceEntry {
  id: string;                 // e.g. "notion", "github", "whatsapp", "code-reviewer"
  kind: MarketplaceKind;
  name: string;
  version: string;
  publisher: string;
  summary: string;
  categories: MarketplaceCategory[];
  tags: string[];
  icon: { type: "lucide" | "svg-url"; value: string };
  harnesses?: string[];       // ["claude", "codex", "opencode", "hermes", "pi"]
  requiresApproval?: boolean; // default true for write-capable plugins
  agentTemplate?: {
    role: string;
    instructions: string;
    recommendedModel?: string;
    requiredPlugins?: string[];
    skills?: string[];
  };
  plugin?: PluginTransportSpec;
  skillSource?: {
    bundleUrl?: string;       // signed/verified archive or inline markdown files
    files: Array<{ path: string; content: string }>;
  };
}
```

#### Storage & Security (`server/marketplace.mts`, `server/routes/marketplace.mts`)
- **Registry Sources:**
  1. Bundled MIT catalog JSON (`server/catalog/marketplace.json`) shipped with Pixza Bot (zero external dependency).
  2. Optional remote catalog URL (`MARKETPLACE_REGISTRY_URL`) cached in `$THREEBOT_HOME/bots/.botapp/marketplace-cache.json` with SHA-256 verification.
  3. Custom/local marketplace entries (`marketplace-custom.json`).
- **Installed State (`installed_marketplace_items` SQLite table in `server/db.mts`):**
  - `id`, `kind`, `version`, `scope` (`global` | `bot:<slug>`), `enabled`, `config_json` (non-secret fields only; secrets stored in `vault.enc` via `vault.mts`), `installed_at`, `updated_at`.
- **Installation Flows:**
  - **Agent:** Calls `createBot` with pre-populated `AGENTS.md` standing instructions, avatar seed, skills, and MCP bindings.
  - **Plugin (MCP):** Validates `validServerName(id)` (`server/mcp-servers.mts`), stores secrets in Vault, writes MCP entry via `syncBotMcpViaT3` / `t3` config, and runs `verifyMcpServer` (`server/mcp-verify.mts`).
  - **Plugin (Channel):** Enables channel driver (e.g., WhatsApp) and launches pairing modal.
  - **Skill:** Writes `SKILL.md` + supporting files into `.agents/skills/<name>/` (and optionally symlinks/copies for `.claude/skills`, `.codex/skills`, `.opencode/skills`) guarded by `isStrictlyWithin()` (`server/bot-skills.mts`) to block path traversal.
- **HTTP API (`server/routes/marketplace.mts`):**
  - `GET /api/marketplace?kind=&category=&q=&installed=` — list catalog merged with install state.
  - `GET /api/marketplace/:id` — detailed manifest + setup schema + permissions preview.
  - `POST /api/marketplace/:id/install` — `{ scope, config, secrets }` -> writes secrets to Vault, installs item, emits SSE refresh.
  - `PATCH /api/marketplace/:id` — enable/disable, change approval mode (`ask` | `automatic`), update non-secret config.
  - `DELETE /api/marketplace/:id?scope=` — clean uninstall and MCP/skill cleanup.

#### Frontend (`web/src/components/Marketplace.tsx`)
- Accessible directly from the left **Sidebar** (puzzle/store icon) and **Settings**.
- 3 top-level tabs: **Agents**, **Plugins & Apps**, **Skills**.
- Tag filter chips (`All`, `Data & Analytics`, `Design`, `Coding`, `Productivity`, `Documents`, `Research`, `Automation`), search box, `Installed only` toggle, and **Install for Bot vs. Install Globally** selector.

---

### 3.2 Browser Companion Extension & Built-in Browser Upgrade (`F2`, `F3`)

#### Part A: Chrome Extension (`extensions/chrome/` — Manifest V3)
- **Components:**
  - `manifest.json` (`sidePanel`, `activeTab`, `tabs`, `scripting`, `storage`, `tabGroups`)
  - `background.ts`: maintains authenticated WebSocket to Pixza Bot gateway (`ws://127.0.0.1:3780/api/browser-ext/ws?token=<pairingToken>`), manages Chrome `tabGroups` badge/highlight for Bot-controlled tabs.
  - `sidepanel/`: embedded lightweight React view talking to the Pixza Bot gateway (select Bot, chat, attach current tab/selection, approve/deny site actions).
  - `content.ts`: bounded DOM/accessibility snapshotter (text, interactive element refs `[e1..eN]`, form labels, selected text) and input executor (`click`, `fill`, `select`, `scroll`).
- **Gateway Bridge (`server/browser-ext-bridge.mts`):**
  - Issues short-lived device pairing tokens in `Settings → Browser Extension` (stored hashed in SQLite/access store).
  - Exposes MCP tools on the `bot` MCP server (`server/vault-mcp.mts`):
    - `browser_ext_list_tabs`
    - `browser_ext_read_page` (returns accessibility/element map + URL + title)
    - `browser_ext_act` (`click`, `type`, `navigate`, `scroll` — gated by per-origin permission)
    - `browser_ext_fill_secret` (resolves Vault credential on server, injects into focused password/username field without returning secret value to the model, mirroring `preview-broker.mts`).
- **Per-Origin Permission Gate:**
  - First interaction on any new origin pauses and creates a `Needs You` / side-panel permission card: **Allow once**, **Allow this site**, or **Block**. Rules persist in `browser_site_permissions` SQLite table.

#### Part B: Built-in Browser Workspace Upgrade (`web/src/components/Computer.tsx`, `web/src/lib/previewApi.ts`)
- Upgrade the existing single-tab `ComputerScreen` into `BrowserWorkspace`:
  - **Tab Bar:** list all tabs from `watchBrowser(threadId)`, switch active tab, open new tab, close tab.
  - **Navigation Chrome:** Back / Forward / Reload buttons, editable URL bar (already validates schemes), TLS/status indicator, download pill (`tab.download`).
  - **Inspector Drawer (collapsible):** Console errors, failed network requests, and action timeline so users can debug what a Bot did in the headless browser.
  - **Take Control + Vault Integration:** Existing `takeControl` / `releaseControl` flow stays intact, plus a **Fill from Vault** button when a login form matches a saved Vault domain.

---

### 3.3 Automatic Model Failover (`F4`)

#### Module (`server/model-failover.mts`)
- **Configuration (`settings.json` & `bot.json`):**
  ```ts
  export type ModelTarget = { provider: string; modelId: string; harness?: string };
  export type FailoverPolicy = {
    enabled: boolean;
    chain: ModelTarget[];            // ordered fallback list
    retryOn: Array<"rate_limit" | "quota" | "timeout" | "server_error">;
    cooldownMs: number;              // default 300_000 (5 min)
  };
  ```
- **Execution Flow:**
  1. Gateway watches T3 turn error events (`orchestration` stream).
  2. When a turn fails with a matching `retryOn` signature (e.g., HTTP `429`, `insufficient_quota`, upstream `502/503`, stream timeout), marks the failing `ModelTarget` in an in-memory cooldown map.
  3. Selects the next non-cooled-down target in `bot.failover.chain` (falling back to global `settings.failover.chain`).
  4. Issues a T3 thread model update + recovery prompt carrying a compact context handoff marker (so no user prompt is lost), and records a system event in chat: `"Switched from <A> to <B> (rate limit)"`.
  5. Enforces a `maxSwitchesPerTurn` guard (`2`) to prevent infinite retry loops.

---

### 3.4 Messaging Channels & WhatsApp Bridge (`F5`)

#### Module (`server/channels/`)
- `server/channels/types.mts`: `ChannelAdapter` interface (`start`, `stop`, `pairingStatus`, `sendMessage`, `onMessage`).
- `server/channels/whatsapp.mts`:
  - Uses an MIT/Apache-compatible WhatsApp Web linked-device library (e.g., `@whiskeysockets/baileys`, storing auth state encrypted or mode `0600` under `$THREEBOT_HOME/channels/whatsapp/`).
  - **Modes:**
    - `personal` ("Message yourself" + explicitly allowlisted JIDs/groups).
    - `dedicated` (bot number: unknown senders receive a one-time 6-digit pairing code; user approves/denies inside Pixza Bot's **Needs You** inbox).
  - Routes inbound messages to the mapped Bot's main T3 thread (or `@BotName` routing) and streams final assistant replies back to WhatsApp (respecting `Needs You` pause for approvals).
- **Routes (`server/routes/channels.mts`):**
  - `GET /api/channels/whatsapp/status`
  - `POST /api/channels/whatsapp/pair` (`method: "qr" | "code"`, `phoneNumber?`)
  - `POST /api/channels/whatsapp/approve` (`senderId`, `code`, `botSlug`)
  - `DELETE /api/channels/whatsapp` (unlink & wipe session)

---

### 3.5 Task Queues & Handoffs (`F6`)

- **Storage (`task_queue` SQLite table in `server/db.mts`):**
  - `id`, `bot_slug`, `room_id`, `prompt`, `attachments_json`, `status` (`queued` | `running` | `paused` | `done` | `failed` | `canceled`), `priority`, `position`, `created_at`, `started_at`, `finished_at`.
- **Gateway Coordinator (`server/task-queue.mts`):**
  - Serializes queued tasks per Bot (or runs parallel tasks in Rooms/subagents), supports **Pause**, **Resume**, **Move Up/Down**, **Reassign to another Bot**, and **Cancel** via `/api/queue/*` and SSE updates to `web/src/components/QueuedWork.tsx`.

---

### 3.6 Desktop Packaging & Commercial Auth (`F7`, `F8`, `I3`, `I4`)

- **Unified Desktop Shell (`desktop/` or upgrading `windows/` + `macos/`):**
  - Packages `web/dist` + `server/` + T3 Code process supervisor in one tray-enabled desktop app (auto-start, deep links `threebot://`, native notification click -> open thread/card, local extension WebSocket ready on launch).
- **Commercial Multi-User Auth (Optional Mode):**
  - Keep single-user `127.0.0.1` mode as default for personal installs.
  - Add `AUTH_MODE=multi` option backed by SQLite `users` + `sessions` + `audit_logs` tables, workspace roles (`owner`, `admin`, `member`), optional OIDC/SSO, and `GET /api/audit/export?format=json|csv`.

---

## 4. Phased Delivery Plan & Verification

| Phase | Scope | Key Deliverables | Verification |
| --- | --- | --- | --- |
| **Phase 1: Marketplace Foundation** | `F1`, `I1`, `I2`, `I5` | `shared/marketplace.mts`, `server/marketplace.mts`, `server/routes/marketplace.mts`, starter catalog JSON, `web/src/components/Marketplace.tsx`, skill install/uninstall in `bot-skills.mts` | Unit tests for manifest validation, path safety, Vault secret isolation; `npm run check` passes |
| **Phase 2: Browser Extension & Workspace** | `F2`, `F3` | `extensions/chrome/` (MV3 side panel + permissions), `server/browser-ext-bridge.mts`, Vault fill integration, multi-tab `Computer.tsx` upgrade | Playwright tests for tab index/events + extension WS handshake & origin permission gating |
| **Phase 3: Reliability & Channels** | `F4`, `F5`, `F6` | `server/model-failover.mts`, `server/task-queue.mts`, `server/channels/whatsapp.mts`, UI controls in `SettingsDialog.tsx` & `QueuedWork.tsx` | Simulated `429`/timeout failover unit tests, queue state tests, WhatsApp pairing/allowlist tests |
| **Phase 4: Desktop, Pairing & Commercial Auth** | `F7`, `F8`, `I3`, `I4` | Provider setup wizard, QR device pairing, multi-user auth/RBAC + audit export, desktop tray packaging | Integration & build checks (`npm run check`, Windows/macOS package smoke tests) |

### Global Verification Gate
Every phase must pass:
```sh
npm run check
```
(covering TypeScript typechecks, web unit tests, web production build, server tests, and asset checks in `scripts/check.mts`).
