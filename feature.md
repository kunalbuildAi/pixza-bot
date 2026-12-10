# Feature Matrix & Gap Analysis: Pixza Bot + OpenBot Parity Plan

> **Clean-Room & Licensing Policy**
> - **Base Upstream:** `swk-tools/threebot` (`MIT`) and **T3 Code** (`pingdotgg/t3code`, `MIT`).
> - **REA** (`morluto/rea` / `rea-agents`) is **MIT-licensed**.
> - **OpenBot** (`nightly-labs/openbot` / `openbot.run`) is **PolyForm Noncommercial 1.0.0**.
> - We **never** copy, redistribute, or derive code from OpenBot's repository or binaries. We use **REA (`rea-agents`)** strictly for clean-room behavioral inspection and parity verification, then implement every feature from scratch in MIT-licensed TypeScript inside Pixza Bot.

---

## 1. Current Pixza Bot Baseline (Already Built)

Verified in this repository (`server/`, `web/src/`, `shared/`, `docs/architecture.md`):

| Area | Current Pixza Bot Capability | Key Existing Files |
| --- | --- | --- |
| **Core Bot Runtime** | Each Bot maps to a T3 Code project/thread (`mainThreadId`), supporting Claude, Codex, Cursor, Grok Build, OpenCode, Antigravity, Muse Code, Pi, fx, and ACP agents (e.g., Hermes). | [server/gateway.mts](server/gateway.mts), [server/t3rpc.mts](server/t3rpc.mts), [server/provisioner.mts](server/provisioner.mts) |
| **Memory & Instructions** | Plain Markdown (`memory/MEMORY.md`, `memory/log.md`, `.botapp/shared-memory.md`), revision-checked edits, automatic tidy routines, local `memory_search` MCP tool, and managed/user standing instructions (`AGENTS.md`). | [server/memory.mts](server/memory.mts), [server/memory-search.mts](server/memory-search.mts), [server/instructions.mts](server/instructions.mts) |
| **Rooms (Multi-Bot)** | Named group chats (`2–8` Bots) with `panel` (parallel) and `roundtable` (sequential + `@mention` waves) modes, inline approval/question cards, and file attachments. | [server/rooms.mts](server/rooms.mts), [server/room-turn.mts](server/room-turn.mts), [web/src/components/Rooms.tsx](web/src/components/Rooms.tsx) |
| **Login Vault** | AES-256-GCM encrypted store (`vault.enc`), CSV import/export, and `vault_fill_password` / `vault_fill_username` via T3's preview stream without exposing plaintext passwords to models. | [server/vault.mts](server/vault.mts), [server/vault-mcp.mts](server/vault-mcp.mts), [server/preview-broker.mts](server/preview-broker.mts) |
| **Browser (Basic)** | T3 server headless browser streamed as JPEG frames with **Take control** mouse/keyboard forwarding and single-tab thumbnail view. | [web/src/components/Computer.tsx](web/src/components/Computer.tsx), [web/src/lib/previewApi.ts](web/src/lib/previewApi.ts) |
| **Apps & Skills (Partial)** | Separate views: `ConnectApps` (requires external **Executor** container), `McpServers` (manual JSON/form), and read-only `SkillsView` (`Copy command` only). | [web/src/components/ConnectApps.tsx](web/src/components/ConnectApps.tsx), [web/src/components/SkillsView.tsx](web/src/components/SkillsView.tsx), [server/bot-skills.mts](server/bot-skills.mts) |
| **Remote & Multi-Machine** | Tailscale (`tailscale serve` + `svc:threebot`), Cloudflare quick tunnel, Cloudflare Access, Web Push notifications, and Bot failover across linked T3 machines. | [server/remote-access.mts](server/remote-access.mts), [server/machines.mts](server/machines.mts), [server/bot-placement.mts](server/bot-placement.mts) |
| **Sandboxing & Tokens** | Optional OS-user or Docker container isolation (`THREEBOT_SANDBOX_MODE`) and per-Bot scoped MCP tokens (`tb_mcp_...`). | [server/sandbox.mts](server/sandbox.mts), [server/mcp-token-broker.mts](server/mcp-token-broker.mts), [docs/SANDBOX.md](docs/SANDBOX.md) |
| **Projects, Routines, Voice** | Shared Projects beta board, natural-language scheduled Routines, `Needs You` approval cards, VoiceDock dictation/TTS, and Windows/macOS wrappers. | [server/projects.mts](server/projects.mts), [web/src/components/VoiceDock.tsx](web/src/components/VoiceDock.tsx), [windows/](windows/), [macos/](macos/) |

---

## 2. Features Missing From Pixza Bot (To Add From OpenBot)

| ID | Feature | What OpenBot Does | What We Will Build in Pixza Bot | Priority |
| --- | --- | --- | --- | --- |
| **F1** | **Built-in Marketplace (Agents, Plugins/Apps, Skills)** | Single sidebar Marketplace with 3 tabs (`Agents`, `Plugins`, `Skills`), category/tag filters (`Data & Analytics`, `Design`, `Coding`, `Productivity`, `Documents`, `Research`, `Automation`), 266+ app connectors, 1-click install, and scoped credentials. | Unified `Marketplace` modal/page in `web/` backed by a curated + custom-registry engine in `server/marketplace.mts`: 1-click install for **Agent Templates** (role + instructions + starter skills + MCP), **App Plugins** (bundled native MCP presets + OAuth/API key forms without requiring external Executor), and **Skills** (written safely into harness skill folders). | **P0** |
| **F2** | **Chrome Side-Panel Browser Extension + Live Tab Control** | Companion Chrome extension places agents inside Chrome's side panel, highlights controlled tabs, shows permission prompts per site, reads open tabs/selections, and acts in the user's logged-in browser. | Clean-room Manifest V3 extension (`extensions/chrome/`) pairing with Pixza Bot gateway over loopback WebSocket (`ws://127.0.0.1:3780/api/browser-ext/ws`): side-panel Bot chat, active-tab context attach, per-origin permission gate (`Allow once` / `Always allow` / `Block`), DOM/accessibility snapshot, click/type/fill (with Vault password injection), and tab-group visual badge. | **P0** |
| **F3** | **Upgraded Built-in Browser Workspace** | Dedicated embedded browser experience with multi-tab management, site permissions, and seamless agent-human handoff. | Upgrade `Computer.tsx` + `previewApi.ts` from a single-frame viewer into a full **Browser Workspace**: multi-tab strip, address bar + navigation history + reload, bookmarks/pinned apps, download manager, DevTools console/network log drawer, and per-Bot persistent browser profile selector. | **P0** |
| **F4** | **Automatic Mid-Run Model Failover** | When a provider hits rate limits (`429`), quota caps, or outages, the agent automatically switches to a configured backup model/provider without losing thread context. | `server/model-failover.mts`: ordered failover chain per Bot and workspace default (`primary -> fallback[1..N]`), error classifier (`rate_limit`, `quota`, `timeout`, `auth`), automatic context handoff & turn retry on next T3 provider/model, plus live UI notice in chat. | **P1** |
| **F5** | **Built-in Messaging Channels (WhatsApp First)** | Link WhatsApp via QR or pairing code from Marketplace → Apps → WhatsApp; supports personal self-chat or dedicated bot number with verification-code approval for unknown senders. | Pluggable `server/channels/` adapter framework starting with **WhatsApp** (`linked-device` QR + pairing code, `self-only` vs `allowlist` + 6-digit approval code routed to `Needs You` inbox), plus Telegram/Slack/Discord adapter slots. | **P1** |
| **F6** | **Visual Task Queue & Execution Controls** | Persistent per-agent task queues where users can inspect, pause, resume, reorder, reassign, or cancel queued multi-step runs. | `server/task-queue.mts` + upgraded `QueuedWork.tsx`: explicit queue view per Bot and globally, pause/resume/cancel/reprioritize/reassign controls, and structured step/subagent dependency cards. | **P1** |
| **F7** | **Zero-Config Companion Pairing & Relay Option** | Desktop/mobile companions pair with a hosted node via outbound relay/WebRTC without opening inbound ports or configuring tunnels manually. | One-click **Pair Device** QR/code flow (building on `remote-access.mts` + `mobileLink.ts`) plus optional self-hosted WebSocket relay bridge for users behind strict NAT without Tailscale. | **P2** |
| **F8** | **Commercial Multi-User Auth, RBAC & Audit Export** | Business/Team tiers include centralized admin controls, SSO, SCIM provisioning, and audit log exports. | Upgrade single-password `access.mts` to optional multi-user accounts (email/password + OIDC/SSO + SCIM hooks), Space/Bot RBAC (`owner`, `admin`, `member`), and downloadable JSON/CSV audit logs. | **P2** |

---

## 3. Existing Pixza Bot Features to Improve (Informed by OpenBot)

| ID | Existing Feature | Current Limitation in Pixza Bot | Improvement Plan |
| --- | --- | --- | --- |
| **I1** | **Skills Management** (`SkillsView.tsx`, `bot-skills.mts`) | Strictly read-only; only copies `/skill-name` commands and shows cross-harness warnings. | Add 1-click **Install / Enable / Disable / Update / Uninstall** from the Marketplace, skill editor, and automatic cross-harness syncing (`.agents/skills`, `.claude/skills`, `.codex/skills`, `.opencode/skills`). |
| **I2** | **App Integrations** (`ConnectApps.tsx`, `executor-client.mts`) | Depends on a separate external `Executor` service; empty if `EXECUTOR_URL` isn't configured. | Ship **Zero-Dependency Built-in MCP Connectors** in the Marketplace (Notion, GitHub, Linear, Google Workspace, Figma, Slack, Obsidian, Postgres, Stripe, Canva, etc.) while keeping `Executor` as an optional enterprise catalog backend. |
| **I3** | **Desktop Experience** (`windows/`, `macos/`) | Thin launcher around the web UI + separate `t3 serve` setup. | Bundle a unified **Desktop App** (Electron or Tauri/native host) with system tray, auto-managed `t3 serve` + gateway lifecycle, native notifications, and Chrome extension native-messaging/WebSocket pairing. |
| **I4** | **Provider & Harness Onboarding** (`ModelPicker.tsx`) | Assumes providers are already configured and signed in inside T3 Code manually. | Add a **Provider Readiness & Setup Wizard** inside Settings: detects installed CLIs (`claude`, `codex`, `opencode`, `hermes`, `agy`, `ollama`), shows auth status, runs login/API-key setup, and configures failover order. |
| **I5** | **Bot Templates & Export** (`bot-archive.mts`, `NewBotDialog.tsx`) | ZIP import/export exists, but creating a Bot starts from a blank form or basic role text. | Power **Create New Bot** directly from Marketplace **Agent Templates** (pre-filled role, standing instructions, avatar, default skills, MCP apps, and starter routines). |
| **I6** | **Vault & Payment / Action Approvals** (`Vault.tsx`, `Cards.tsx`) | Vault fills web logins; approvals cover tool calls. | Add **Domain-Scoped Credential Rules** (exact origin match + user confirmation toggle), **Per-Bot Spend/Token Caps**, and clearer visual diffs on file/browser actions before approval. |

---

## 4. How REA (`morluto/rea`) Fits Into Our Engineering Workflow

We use **REA (`rea-agents`)** as our clean-room reverse-engineering & verification workbench — **not** to copy proprietary code:

1. **Inspect behavior & structure** of OpenBot (black-box UI flows, Chrome extension host protocol, marketplace manifest schema, WhatsApp pairing state machine, and failover UX) using REA tools (`inspect_desktop_application`, `javascript-route-inventory`, `playwright-traces`, `mcp-catalog-evaluation`) to capture **Evidence** records.
2. **Distill Evidence into clean-room contracts** in `spec.md` (TypeScript interfaces, REST/WS routes, MCP tool definitions, SQLite schemas).
3. **Implement independently** inside Pixza Bot (`server/`, `web/`, `shared/`, `extensions/chrome/`) under the **MIT** license.
4. **Verify parity** with automated Vitest + Playwright tests (`npm run check`) and REA trace comparisons.
