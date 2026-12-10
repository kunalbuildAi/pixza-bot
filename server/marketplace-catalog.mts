import type { MarketplaceEntry } from "../shared/marketplace.mts";

/**
 * Curated MIT built-in Marketplace catalog shipped with Pixza Bot.
 * Covers Agent templates, zero-dependency MCP App Plugins, and reusable Skills.
 */
export const BUILTIN_MARKETPLACE_CATALOG: readonly MarketplaceEntry[] = [
  // ---------------- AGENTS ----------------
  {
    id: "code-reviewer",
    kind: "agent",
    name: "Code Review Partner",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Reviews pull requests, spots security and regression risks, and writes minimal surgical fixes.",
    categories: ["coding"],
    tags: ["git", "pr", "security", "tests"],
    icon: "git-pull-request",
    featured: true,
    agentTemplate: {
      role: "Code Reviewer",
      shape: "clover",
      color: "blue",
      instructions:
        "You are a senior code review partner. Inspect diffs carefully for correctness, edge cases, security regressions, and missing tests. Report concrete file paths and line numbers; avoid vague praise.",
      skills: ["pr-audit"],
      recommendedPlugins: ["github"],
    },
  },
  {
    id: "scope-writer",
    kind: "agent",
    name: "Spec & Scope Writer",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Turns rough product ideas into crisp specs, feature matrices, acceptance criteria, and milestone plans.",
    categories: ["productivity", "documents"],
    tags: ["spec", "prd", "planning", "docs"],
    icon: "file-text",
    featured: true,
    agentTemplate: {
      role: "Product Spec Writer",
      shape: "sparkle",
      color: "purple",
      instructions:
        "Turn rough requests into clear technical specifications and feature checklists. Ask only blocking questions, surface tradeoffs explicitly, and keep docs grounded in verified system constraints.",
      skills: ["doc-synthesizer"],
      recommendedPlugins: ["notion", "linear"],
    },
  },
  {
    id: "research-analyst",
    kind: "agent",
    name: "Deep Research Analyst",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Researches competitors, APIs, and technical docs with cited sources and structured comparison tables.",
    categories: ["research", "data-analytics"],
    tags: ["research", "web", "comparison", "citations"],
    icon: "search",
    featured: true,
    agentTemplate: {
      role: "Research Analyst",
      shape: "sphere",
      color: "teal",
      instructions:
        "Investigate topics thoroughly using primary sources. Separate verified facts from inferences, cite URLs or file paths for every claim, and summarize findings in scannable tables.",
      skills: ["competitor-research"],
      recommendedPlugins: ["brave-search"],
    },
  },
  {
    id: "browser-operator",
    kind: "agent",
    name: "Web Workflow Operator",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Automates repetitive web dashboards, form workflows, and visual QA checks with Take Control handoff.",
    categories: ["automation"],
    tags: ["browser", "qa", "web", "forms"],
    icon: "globe",
    featured: true,
    agentTemplate: {
      role: "Browser Operator",
      shape: "torus",
      color: "orange",
      instructions:
        "Automate web workflows reliably. Never invent credentials—use Vault fill tools for logins and pause for user approval before purchases, deletions, or external submissions.",
      skills: ["browser-qa"],
      recommendedPlugins: ["playwright"],
    },
  },
  {
    id: "launch-coordinator",
    kind: "agent",
    name: "Launch Coordinator",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Tracks release checklists, summarizes daily team activity, and drafts status updates across tools.",
    categories: ["productivity", "automation"],
    tags: ["release", "ops", "digest", "triage"],
    icon: "rocket",
    agentTemplate: {
      role: "Launch Coordinator",
      shape: "cube",
      color: "green",
      instructions:
        "Coordinate releases and daily operational digests. Highlight blockers, unresolved approvals, and owners clearly without fabricating status.",
      skills: ["daily-digest"],
      recommendedPlugins: ["linear", "slack"],
    },
  },

  // ---------------- PLUGINS & APPS ----------------
  {
    id: "playwright",
    kind: "plugin",
    name: "Playwright Browser",
    version: "1.0.0",
    publisher: "Microsoft",
    summary: "Structured browser automation, accessibility snapshots, and web testing via MCP.",
    categories: ["automation", "coding"],
    tags: ["browser", "chromium", "automation", "testing"],
    icon: "globe",
    featured: true,
    plugin: {
      transport: "stdio",
      serverName: "playwright",
      command: "npx",
      args: ["-y", "@playwright/mcp@latest"],
      fields: [],
    },
  },
  {
    id: "github",
    kind: "plugin",
    name: "GitHub",
    version: "1.0.0",
    publisher: "GitHub",
    summary: "Repositories, issues, pull requests, code search, and workflow checks.",
    categories: ["coding"],
    tags: ["git", "prs", "issues", "repos"],
    icon: "github",
    featured: true,
    plugin: {
      transport: "stdio",
      serverName: "github",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      fields: [
        {
          key: "token",
          label: "Personal Access Token",
          required: true,
          secret: true,
          placeholder: "ghp_... or github_pat_...",
          description: "Stored encrypted in T3 secret store; never shown back in responses.",
        },
      ],
      envMap: { token: "GITHUB_PERSONAL_ACCESS_TOKEN" },
    },
  },
  {
    id: "notion",
    kind: "plugin",
    name: "Notion",
    version: "1.0.0",
    publisher: "Notion",
    summary: "Search pages, read databases, draft specs, and update workspace docs.",
    categories: ["productivity", "documents"],
    tags: ["docs", "wiki", "notes", "databases"],
    icon: "book-open",
    featured: true,
    plugin: {
      transport: "http",
      serverName: "notion",
      url: "https://mcp.notion.com/mcp",
      oauth: true,
      fields: [],
    },
  },
  {
    id: "linear",
    kind: "plugin",
    name: "Linear",
    version: "1.0.0",
    publisher: "Linear",
    summary: "Triage issues, track sprints, update statuses, and link PRs.",
    categories: ["coding", "productivity"],
    tags: ["issues", "roadmap", "sprints", "triage"],
    icon: "layers",
    featured: true,
    plugin: {
      transport: "http",
      serverName: "linear",
      url: "https://mcp.linear.app/mcp",
      oauth: true,
      fields: [],
    },
  },
  {
    id: "figma",
    kind: "plugin",
    name: "Figma",
    version: "1.0.0",
    publisher: "Figma",
    summary: "Inspect Figma frames, design tokens, and components for frontend builds.",
    categories: ["design", "coding"],
    tags: ["ui", "design", "tokens", "prototypes"],
    icon: "figma",
    featured: true,
    plugin: {
      transport: "http",
      serverName: "figma",
      url: "https://mcp.figma.com/mcp",
      oauth: true,
      fields: [],
    },
  },
  {
    id: "canva",
    kind: "plugin",
    name: "Canva",
    version: "1.0.0",
    publisher: "Canva",
    summary: "Create, resize, review, and export Canva designs from your Bot.",
    categories: ["design"],
    tags: ["graphics", "slides", "brand"],
    icon: "palette",
    plugin: {
      transport: "http",
      serverName: "canva",
      url: "https://mcp.canva.com/mcp",
      oauth: true,
      fields: [],
    },
  },
  {
    id: "slack",
    kind: "plugin",
    name: "Slack",
    version: "1.0.0",
    publisher: "Slack",
    summary: "Read channels, summarize threads, and post updates with approval.",
    categories: ["productivity"],
    tags: ["chat", "channels", "team"],
    icon: "message-square",
    plugin: {
      transport: "stdio",
      serverName: "slack",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-slack"],
      fields: [
        { key: "botToken", label: "Slack Bot Token", required: true, secret: true, placeholder: "xoxb-..." },
        { key: "teamId", label: "Workspace Team ID", required: true, secret: false, placeholder: "T01234567" },
      ],
      envMap: { botToken: "SLACK_BOT_TOKEN", teamId: "SLACK_TEAM_ID" },
    },
  },
  {
    id: "postgres",
    kind: "plugin",
    name: "PostgreSQL",
    version: "1.0.0",
    publisher: "MCP",
    summary: "Inspect schemas and run read-only SQL analytics against PostgreSQL databases.",
    categories: ["data-analytics", "coding"],
    tags: ["sql", "database", "analytics"],
    icon: "database",
    plugin: {
      transport: "stdio",
      serverName: "postgres",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-postgres"],
      fields: [
        {
          key: "connectionUrl",
          label: "PostgreSQL Connection URL",
          required: true,
          secret: true,
          placeholder: "postgres://user:pass@127.0.0.1:5432/db",
        },
      ],
      envMap: { connectionUrl: "POSTGRES_URL" },
    },
  },
  {
    id: "supabase",
    kind: "plugin",
    name: "Supabase",
    version: "1.0.0",
    publisher: "Supabase",
    summary: "Manage Supabase projects, Postgres tables, auth, edge functions, and logs.",
    categories: ["data-analytics", "coding"],
    tags: ["postgres", "auth", "backend"],
    icon: "database",
    plugin: {
      transport: "http",
      serverName: "supabase",
      url: "https://mcp.supabase.com/mcp",
      oauth: true,
      fields: [],
    },
  },
  {
    id: "stripe",
    kind: "plugin",
    name: "Stripe",
    version: "1.0.0",
    publisher: "Stripe",
    summary: "Query customers, subscriptions, invoices, and payment events.",
    categories: ["data-analytics", "productivity"],
    tags: ["payments", "billing", "saas"],
    icon: "credit-card",
    plugin: {
      transport: "http",
      serverName: "stripe",
      url: "https://mcp.stripe.com",
      oauth: true,
      fields: [],
    },
  },
  {
    id: "vercel",
    kind: "plugin",
    name: "Vercel",
    version: "1.0.0",
    publisher: "Vercel",
    summary: "Inspect deployments, build logs, domains, and environment settings.",
    categories: ["coding", "automation"],
    tags: ["deploy", "hosting", "logs"],
    icon: "cloud",
    plugin: {
      transport: "http",
      serverName: "vercel",
      url: "https://mcp.vercel.com",
      oauth: true,
      fields: [],
    },
  },
  {
    id: "sentry",
    kind: "plugin",
    name: "Sentry",
    version: "1.0.0",
    publisher: "Sentry",
    summary: "Triage production exceptions, stack traces, and release regressions.",
    categories: ["coding", "data-analytics"],
    tags: ["errors", "monitoring", "traces"],
    icon: "bug",
    plugin: {
      transport: "http",
      serverName: "sentry",
      url: "https://mcp.sentry.dev/mcp",
      oauth: true,
      fields: [],
    },
  },
  {
    id: "brave-search",
    kind: "plugin",
    name: "Brave Web Search",
    version: "1.0.0",
    publisher: "MCP",
    summary: "Fast live web and news search for research and fact-checking.",
    categories: ["research"],
    tags: ["search", "web", "news"],
    icon: "search",
    plugin: {
      transport: "stdio",
      serverName: "brave-search",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-brave-search"],
      fields: [
        { key: "apiKey", label: "Brave Search API Key", required: true, secret: true, placeholder: "BSA..." },
      ],
      envMap: { apiKey: "BRAVE_API_KEY" },
    },
  },
  {
    id: "memory-graph",
    kind: "plugin",
    name: "Knowledge Graph Memory",
    version: "1.0.0",
    publisher: "MCP",
    summary: "Persistent entity/relation graph memory server alongside Markdown memory.",
    categories: ["productivity", "research"],
    tags: ["memory", "knowledge-graph"],
    icon: "brain",
    plugin: {
      transport: "stdio",
      serverName: "memory-graph",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-memory"],
      fields: [],
    },
  },

  // ---------------- SKILLS ----------------
  {
    id: "pr-audit",
    kind: "skill",
    name: "PR Security & Quality Audit",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Structured diff review workflow for bugs, auth checks, leaks, and test coverage.",
    categories: ["coding"],
    tags: ["review", "security", "diff"],
    icon: "shield-check",
    featured: true,
    skill: {
      name: "pr-audit",
      harnesses: ["claude", "codex", "opencode", "pi", "hermes"],
      files: [
        {
          path: "SKILL.md",
          content: `---
name: pr-audit
description: Audit a git diff or pull request for correctness, security vulnerabilities, secret leaks, and missing tests.
---

# PR Security & Quality Audit

1. Inspect the changed files (\`git diff\` or target branch comparison) before commenting.
2. Check for:
   - Auth, permission, and origin checks on every new or edited route.
   - Path traversal or unsafe file/shell input handling.
   - Hardcoded secrets, tokens, or unredacted credential logging.
   - Missing error handling and untested edge cases.
3. Report findings ordered by severity with exact file paths, line numbers, and minimal fixes.
`,
        },
      ],
    },
  },
  {
    id: "browser-qa",
    kind: "skill",
    name: "Browser QA & Flow Check",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Verifies user flows, console errors, and responsive layout in the Bot browser.",
    categories: ["automation", "coding"],
    tags: ["browser", "qa", "e2e", "ui"],
    icon: "monitor-check",
    featured: true,
    skill: {
      name: "browser-qa",
      harnesses: ["claude", "codex", "opencode", "pi", "hermes"],
      files: [
        {
          path: "SKILL.md",
          content: `---
name: browser-qa
description: Walk through a web app flow in the browser, verify interactive states, check console/network errors, and pause for user takeover on sign-in.
---

# Browser QA & Flow Check

1. Open the target URL and capture an initial snapshot.
2. Exercise the primary user flow step by step and check for console or failed HTTP responses.
3. If authentication or CAPTCHA appears, use Vault fill tools if allowed or ask the user to Take Control.
4. Summarize verified passes and any broken states with exact URLs and repro steps.
`,
        },
      ],
    },
  },
  {
    id: "daily-digest",
    kind: "skill",
    name: "Daily Status Digest",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Produces a concise daily briefing of open tasks, blockers, and recent updates.",
    categories: ["productivity"],
    tags: ["routine", "briefing", "summary"],
    icon: "calendar-check",
    skill: {
      name: "daily-digest",
      harnesses: ["claude", "codex", "opencode", "pi", "hermes"],
      files: [
        {
          path: "SKILL.md",
          content: `---
name: daily-digest
description: Compile a concise status digest covering completed items, active work, and pending decisions.
---

# Daily Status Digest

1. Gather updates from connected tools, Projects board, and recent logs.
2. Group output into: **Completed**, **In Progress**, and **Needs Decision**.
3. If nothing changed since the previous run, reply \`(pass)\` during scheduled routines.
`,
        },
      ],
    },
  },
  {
    id: "competitor-research",
    kind: "skill",
    name: "Structured Competitor Research",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Builds evidence-backed feature and pricing comparison tables with source links.",
    categories: ["research", "documents"],
    tags: ["research", "competitors", "pricing"],
    icon: "table",
    skill: {
      name: "competitor-research",
      harnesses: ["claude", "codex", "opencode", "pi", "hermes"],
      files: [
        {
          path: "SKILL.md",
          content: `---
name: competitor-research
description: Compare products using verified public evidence, license terms, pricing, and clear gap tables.
---

# Structured Competitor Research

1. Verify current pricing, licensing, and documented capabilities from primary sources.
2. Present a compact comparison table covering capabilities, limitations, and gaps.
3. Flag any unverified or ambiguous details explicitly rather than extrapolating.
`,
        },
      ],
    },
  },
  {
    id: "doc-synthesizer",
    kind: "skill",
    name: "Spec & Feature Synthesizer",
    version: "1.0.0",
    publisher: "Pixza Bot",
    summary: "Turns notes and behavioral specs into clean feature matrices and implementation plans.",
    categories: ["documents", "productivity"],
    tags: ["spec", "architecture", "docs"],
    icon: "file-code",
    skill: {
      name: "doc-synthesizer",
      harnesses: ["claude", "codex", "opencode", "pi", "hermes"],
      files: [
        {
          path: "SKILL.md",
          content: `---
name: doc-synthesizer
description: Convert product goals and findings into a structured spec.md and feature.md grounded in the existing codebase.
---

# Spec & Feature Synthesizer

1. Inspect the current codebase before proposing new files, routes, or schemas.
2. Separate baseline capabilities, net-new gaps, and improvements to existing modules.
3. Define concrete data models, API contracts, security checks, and test criteria.
`,
        },
      ],
    },
  },
];
