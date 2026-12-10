<p align="center"><img src="web/public/icon-192.png" width="112" alt="Pixza Bot" /></p>

<h1 align="center">Pixza Bot</h1>

<p align="center"><b>Self-hosted AI agent workspace with a native Pixza Engine, multi-provider CLI &amp; API harnesses, built-in Marketplace, side-by-side Browser Workspace, Chrome Companion extension, and Windows Desktop app.</b></p>

<p align="center">
  <a href="#features"><b>Features</b></a> ·
  <a href="#screenshots"><b>Screenshots</b></a> ·
  <a href="#run-from-source"><b>Run from source</b></a> ·
  <a href="spec.md">Spec</a> ·
  <a href="feature.md">Feature Matrix</a> ·
  <a href="docs/architecture.md">Architecture</a>
</p>

![Pixza Bot Workspace Launchpad](docs/assets/screenshots/01-workspace.png)

**Pixza Bot** is an open-source, self-hosted personal AI agents platform running a standalone **Native Pixza Engine** (`server/native/`) with zero dependency on external orchestration daemons. Run your Bots against your existing CLI agent subscriptions (**Codex**, **Claude Code**, **OpenCode**, **Hermes**, **Grok Build**, **Antigravity**, **Pi**, **Kiro**, **Cursor**, **Muse**) or direct Cloud &amp; Local APIs (**OpenAI**, **Anthropic**, **OpenRouter**, **xAI**, **DeepSeek**, **Groq**, **Together**, **Mistral**, **Ollama**, and OpenAI-compatible endpoints) on your own machine with **$0 markup**.

---

## Screenshots

### Agent Workspace &amp; Launchpad
Centered agent launchpad with quick actions, side-by-side detail drawer, per-Bot spend caps, and live streaming progress pills.

![Pixza Bot Workspace Launchpad](docs/assets/screenshots/01-workspace.png)

### Built-in Marketplace
Install one-click Agent templates, STDIO/HTTP MCP app plugins (GitHub, Notion, Linear, Canva, Figma, Playwright, Slack), reusable skills, or add custom packages.

![Pixza Bot Built-in Marketplace](docs/assets/screenshots/02-marketplace.png)

### Models &amp; Providers Hub
Auto-detects installed agent CLIs on your host (`Claude Code`, `Codex CLI`, `Hermes Agent`, `OpenCode`, and more), discovers live models across harnesses, and lets you configure cloud or local API keys in one place.

![Pixza Bot Models & Providers Hub](docs/assets/screenshots/03-providers.png)

### Side-by-Side Browser Workspace &amp; Your Own Chrome Browser
Open the docked or fullscreen Browser Workspace alongside chat with **Built-in | Chrome** switching, **Take control**, live Console &amp; Network inspector, Quick Apps, and encrypted Vault autofill — or pair the Chrome Side-Panel Extension directly with **your own Chrome browser** while keeping private credentials local.

![Pixza Bot Browser Workspace](docs/assets/screenshots/04-browser-workspace.png)

---

## Features

### Native Pixza Engine &amp; Multi-Provider Harnesses
- **Standalone native engine (`server/native/`)**: Built-in SQLite thread/message persistence, run execution, subagent delegation, tool activity telemetry, and clean process supervision without external T3 runtime dependencies.
- **22 Providers &amp; Harnesses**:
  - **Agent Runtimes &amp; CLIs**: Codex, Claude Code, OpenCode, Hermes Agent, Grok Build, Antigravity (`gemini-cli`), Pi, Kiro, Cursor Agent CLI, Muse Code.
  - **Cloud &amp; Local APIs**: OpenAI, Anthropic, Google Gemini API, OpenRouter, xAI, DeepSeek, Groq, Together, Fireworks, Mistral, Ollama, and custom OpenAI-compatible endpoints.
- **All Models Picker &amp; Instant Switching**: Browse models grouped by provider or across **All Models** from the composer workspace bar, with automatic CLI binary &amp; model cache discovery.
- **Model Failover &amp; Task Queue**: Configure fallback provider chains (`server/model-failover.mts`) and background job queues (`server/task-queue.mts`) for resilient execution.

### Browser Automation &amp; Your Own Chrome Browser
- **Side-by-Side &amp; Fullscreen Browser Workspace**: Split dock next to any chat with Back / Forward / Reload navigation, URL bar, **New Tab** quick-launch app bookmarks, **Take control** mouse/keyboard handoff, and **Activity log / Console / Network** tabs.
- **Built-in | Chrome Switcher**: Use an isolated local Chromium session or attach directly to **your own Chrome browser** via the unpacked Chrome Side-Panel Extension (`extensions/chrome/`), keeping local sessions and browsing private on your machine.
- **Vault Autofill (`AES-256-GCM`)**: Bots can populate logins in the Browser Workspace through guarded Vault fill actions without exposing raw passwords in prompts or model logs.

### Marketplace, MCP Servers &amp; Skills
- **Built-in Catalog (`server/marketplace-catalog.mts`)**: Curated Agent templates, MCP server integrations, and portable Bot skills, plus custom plugin installation and one-click Bot creation.
- **Cross-Harness Skills &amp; Instructions**: Per-Bot standing `INSTRUCTIONS.md`, `MEMORY.md` with topic notes &amp; `memory_search`, and portable Bot `.zip` export/import.

### Multi-Bot Coordination, Routines &amp; Channels
- **Bot Map &amp; Rooms**: Visual graph of Bots and multi-Bot Rooms with Roundtable and Panel coordination modes, `@` mentions, and inline approval cards.
- **Routines &amp; Needs You Inbox**: Scheduled recurring runs with quiet `(pass)` status, run progress tracking, fuzzy command palette (`Ctrl+K` / `Cmd+K`), and unified Needs You approvals.
- **Messaging &amp; Remote Access**: Installable PWA with push notifications, Telegram/WhatsApp/Slack/Discord channel bridge framework (`server/channels/`), Zero-Config Device Pairing (`server/pairing.mts`), and Tailscale / Cloudflare Tunnel support.

### Desktop App, Guardrails &amp; Audit
- **Windows Desktop App (`desktop-win/`)**: .NET WebView2 desktop shell + tray-capable launcher and supervisor (`server/desktop-supervisor.mts`, `windows/start-pixza.ps1`).
- **Vault &amp; Spend Guardrails (`server/guardrails.mts`)**: Per-Bot exact-origin Vault matching, confirmation before password fill, daily token caps, and monthly USD caps.
- **Multi-User Auth, RBAC &amp; Audit Export (`server/multi-auth.mts`, `server/routes/audit.mts`)**: Role-based access controls and JSON/CSV audit log export.

---

## Quick comparison

| Capability | Pixza Bot | Hosted Cloud Agents |
|---|---|---|
| **Runtime &amp; data ownership** | 100% self-hosted on Windows, macOS, or Linux; local SQLite, Markdown memory, and local Vault in `~/.threebot` | Cloud-hosted; vendor-controlled storage |
| **Providers &amp; pricing** | Bring your own Codex, Claude, OpenCode, Hermes, Gemini, API keys, or Ollama; $0 markup | Single-vendor billing / markup |
| **Browser workflow** | Side-by-side Built-in Chromium + **Chrome Companion extension** using your own browser + live Inspector | Remote cloud browser or none |
| **Extensibility** | Built-in Marketplace, STDIO/HTTP MCP servers, portable Skills, custom Rooms &amp; Routines | Proprietary plugins |
| **License** | MIT open source | Closed source |

---

## Run from source

Requires **Node.js `>= 22.18`**, at least one signed-in CLI harness (`claude`, `codex`, `opencode`, `hermes`) or API key, and (optional) `.NET 10 SDK` + WebView2 Runtime for the Windows desktop app.

```sh
git clone https://github.com/kunalbuildAi/pixza-bot.git
cd pixza-bot
npm run setup
cp .env.example .env
npm start
```

Open **http://127.0.0.1:3780** in your browser. The Native Pixza Engine starts automatically on port `3773` alongside the gateway.

### Useful scripts

```sh
npm start             # Start Native Pixza Engine + Web Gateway (http://127.0.0.1:3780)
npm run desktop       # Launch via desktop supervisor
npm run desktop:build # Publish Windows desktop binary (desktop-win/)
npm run dev           # Run Vite dev server for frontend iteration
npm run check         # Full suite: web tests, build, server tests, asset & fixture checks
```

### Chrome Companion Extension (Your Own Browser)

1. Open `chrome://extensions` in Google Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `extensions/chrome/`.
3. Pair with your local Pixza Bot gateway in **Settings → Computer** and switch the Browser panel between **Built-in** and **Chrome**.

---

## Documentation

- [Spec (`spec.md`)](spec.md)
- [Feature Matrix (`feature.md`)](feature.md)
- [System Architecture (`docs/architecture.md`)](docs/architecture.md)
- [Self-Hosting Guide (`docs/self-hosting.md`)](docs/self-hosting.md)
- [Harnesses &amp; MCP Setup (`docs/harnesses.md`)](docs/harnesses.md)
- [Security (`SECURITY.md`)](SECURITY.md) &amp; [Privacy (`PRIVACY.md`)](PRIVACY.md)

## License

MIT — see [LICENSE](LICENSE). Notice and third-party attributions are in [NOTICE](NOTICE).
