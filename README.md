# Orbit Terminal (working name)

Orbit Terminal is a redesigned desktop terminal emulator for Linux: one dense workspace with tabs, split panes and a
panel showing what runs in the session. It is built with React, Vite, Electron, node-pty and xterm.js. Real shells run
in a background process, the Orbit host, so sessions survive closing the window. Being built (25 December 2026):
AI-first, with sign-in and sync so people can continue on any device. Scope and phases:
[RFC 0001](docs/rfcs/0001-product-vision-and-scope.md).

## Scope

| Area | Responsibilities | Code | RFC |
| --- | --- | --- | --- |
| Terminal workspace | Tabs, split panes, private tabs, processes panel, status bar, find, shortcuts | `src/App.tsx`, `src/components/` | [0003](docs/rfcs/0003-terminal-workspace.md) |
| Design, themes and layout | Dark and light themes, colour names, narrow-window rules, accessibility | `src/App.css`, `src/index.css` | [0004](docs/rfcs/0004-design-themes-and-layout.md) |
| Desktop shell and host | Electron window, preload bridge, Orbit host with node-pty sessions, Linux packaging | `electron/` | [0002](docs/rfcs/0002-architecture-and-technology.md) |
| Accounts and sign-in *(proposed)* | GitHub, Google, Microsoft sign-in; optional | — | [0005](docs/rfcs/0005-accounts-and-sign-in.md) |
| Command history | Shell integration, record, search, rerun; secret filtering | `electron/shell-integration/`, `electron/lib/history.cjs` | [0006](docs/rfcs/0006-command-history.md) |
| Version control | Git status and Changes panel; GitHub and GitLab pull requests | `electron/features/git.cjs`, `src/components/ChangesPanel.tsx` | [0007](docs/rfcs/0007-version-control.md) |
| AI | Providers and local models, assistant, agents, MCP, skills | `electron/ai/`, `electron/features/ai.cjs`, `src/components/AssistantPanel.tsx` | [0008](docs/rfcs/0008-ai-assistant-agents-and-mcp.md) |
| VS Code extensions *(proposed)* | Themes, terminal and AI extensions from Open VSX | — | [0011](docs/rfcs/0011-vs-code-extensions.md) |
| Orbit for VS Code *(proposed)* | History, AI, sign-in, sync and live sessions inside VS Code's terminal | — | [0012](docs/rfcs/0012-orbit-for-vs-code.md) |
| Orbit service *(proposed)* | Encrypted sync, live sessions across devices | — | [0009](docs/rfcs/0009-sync-and-sessions-across-devices.md) |
| Security and privacy | Keychain, secret filters, data leaving the device, AI permissions | `electron/lib/keychain.cjs`, `electron/lib/secrets.cjs` | [0010](docs/rfcs/0010-security-and-privacy.md) |

## Architecture

```text
Electron main ── window (React + xterm.js, sandboxed, preload bridge only)
     │ Unix socket
Orbit host ── node-pty ──► your shell (bash, zsh), one per pane
     └─ history database (SQLite)
```

- React 19 and TypeScript, built by Vite; icons from `lucide-react`; xterm.js draws the terminal.
- The Orbit host keeps sessions running when the window closes.
- Details: [RFC 0002](docs/rfcs/0002-architecture-and-technology.md).

## Rules that never bend

- The window keeps `contextIsolation: true` and `nodeIntegration: false`; the page reaches the system only through the
  preload bridge.
- Narrow windows hide secondary information; they never cover the terminal.
- The local terminal never needs an account; secrets stay in the system keychain; nothing leaves the device unless the
  person turns it on; AI runs nothing without approval by default ([RFC 0010](docs/rfcs/0010-security-and-privacy.md)).

## Repository layout

```text
src/                   # React interface: App.tsx (workspace), components/, App.css (themes, layout), types.ts
public/                # favicon and static files
electron/main.cjs      # Electron main process; electron/features/ adds git, AI, account and sync
electron/preload.cjs   # preload bridge exposed to the page
electron/host/         # Orbit host: sessions on pseudo-terminals
electron/ai/           # AI providers, prompts, agent approval rules, agents, MCP client, skills
electron/lib/          # history, settings, keychain, secret filters, shell-integration marks
electron/shell-integration/  # Bash and Zsh scripts loaded into each shell
tests/                 # unit tests and host tests (real Bash)
docs/                  # RFCs, status, roadmap, guides (see docs/README.md)
CLAUDE.md              # working rules for Claude and developers
```

## Current status (25 December 2026)

The real terminal, workspace, themes, command history and the security basics are built and tested. Version control,
Accounts, sync and live sessions are next. Details: [`docs/status.md`](docs/status.md); next:
[`docs/roadmap.md`](docs/roadmap.md).

## Development

```bash
npm install
```

```bash
npm run electron:dev
```

Checks, tests and a walkthrough: [development guide](docs/development/guide.md).

## Documentation

Start at [`docs/README.md`](docs/README.md).
