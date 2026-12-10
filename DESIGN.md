# Pixza Bot UI Design System

## Design skill

- `frontend-design-direction` (`C:\Users\ks209\.gemini\config\skills\frontend-design-direction\SKILL.md`)
- `ui-ux-pro-max` (`C:\Users\ks209\.gemini\config\skills\ui-ux-pro-max\SKILL.md`)
- `motion-ui` (`C:\Users\ks209\.gemini\config\skills\motion-ui\SKILL.md`)

## Workspace Direction (Clean-Room MIT)

- **Purpose:** Multi-agent desktop command center for autonomous bots, live computer/browser sessions, scheduled work, marketplace plugins/skills, and communication channels.
- **Audience & Tone:** Daily power-user operator workspace — calm, dense, high-contrast obsidian slate surfaces (`#0a0b0f` / `#101218` / `#171a22` in dark themes, crisp neutral light option), hairline borders, restrained amber/emerald status accents, zero decorative clutter.
- **Architecture:**
  - Compact left workspace rail + collapsible bot/room sidebar (`Sidebar.tsx`) with clear active indicator and quick actions.
  - Unified top workspace header bar (`WorkspaceHeader`) showing active context, bot/provider/model status pill, quick Marketplace/Apps/Settings triggers, and right Inspector drawer toggle.
  - Central work surface (`BotMap`, `Work`, `Marketplace`, `BotChat`, `ComputerOverlay`) with balanced spatial rhythm and zero horizontal overflow.
  - Right-dockable Workspace Inspector drawer (`InspectorDrawer`) on desktop (`Work` / `BotChat`) surfacing active Bot summary, Live Task Queue, and quick Computer/Channels telemetry without leaving context.
- **Motion System:** GPU-composited (`transform`, `opacity`) transitions (`160ms–260ms` smooth cubic-bezier), tactile press feedback, staggered panel entry kept subtle, and mandatory `@media (prefers-reduced-motion: reduce)` override.
