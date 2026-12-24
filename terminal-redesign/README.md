# Orbit Terminal (working name)

Orbit Terminal is a redesigned desktop terminal emulator for Linux: one dense workspace with tabs, split panes and a
panel showing what runs in the session. It is built with React, Vite and Electron. Today it is a **visual prototype**:
the interface works, but command responses are mocked and no real shell runs yet. Proposed next (25 December 2026):
AI-first, with sign-in and sync so people can continue on any device. Scope and phases:
[RFC 0001](docs/rfcs/0001-product-vision-and-scope.md).

## Scope

| Area | Responsibilities | Code | RFC |
| --- | --- | --- | --- |
| Terminal workspace | Tabs, split pane, command line (mocked), clear, process panel, status bar | `src/App.tsx` | [0003](docs/rfcs/0003-terminal-workspace.md) |
| Design, themes and layout | Dark and light themes, colour names, narrow-window rules, accessibility | `src/App.css`, `src/index.css` | [0004](docs/rfcs/0004-design-themes-and-layout.md) |
| Desktop shell | Electron window, preload bridge, Linux packaging | `electron-main.cjs`, `electron-preload.cjs` | [0002](docs/rfcs/0002-architecture-and-technology.md) |
| Accounts and sign-in *(proposed)* | GitHub, Google, Microsoft sign-in; optional | — | [0005](docs/rfcs/0005-accounts-and-sign-in.md) |
| Command history *(proposed)* | Record, search, rerun; secret filtering | — | [0006](docs/rfcs/0006-command-history.md) |
| Version control *(proposed)* | Git status and Changes panel; GitHub and GitLab | — | [0007](docs/rfcs/0007-version-control.md) |
| AI *(proposed)* | Providers and local models, assistant, agents, MCP, skills | — | [0008](docs/rfcs/0008-ai-assistant-agents-and-mcp.md) |
| VS Code extensions *(proposed)* | Themes, terminal and AI extensions from Open VSX | — | [0011](docs/rfcs/0011-vs-code-extensions.md) |
| Orbit for VS Code *(proposed)* | History, AI, sign-in, sync and live sessions inside VS Code's terminal | — | [0012](docs/rfcs/0012-orbit-for-vs-code.md) |
| Orbit service *(proposed)* | Encrypted sync, live sessions across devices | — | [0009](docs/rfcs/0009-sync-and-sessions-across-devices.md) |
| Security and privacy *(proposed)* | Secrets, data leaving the device, AI permissions | — | [0010](docs/rfcs/0010-security-and-privacy.md) |

## Architecture

```text
Electron main process ──► BrowserWindow ──► React UI (Vite build)
                         (context-isolated, preload bridge only)
Phase 2: + pseudo-terminal ──► your shell (bash, zsh)
```

- React 19 and TypeScript, built by Vite; icons from `lucide-react`.
- Electron hosts the page only; the pseudo-terminal library is not chosen yet.
- Details: [RFC 0002](docs/rfcs/0002-architecture-and-technology.md).

## Rules that never bend

- Nothing may look like it runs a real command while responses are mocked.
- The window keeps `contextIsolation: true` and `nodeIntegration: false`; the page reaches the system only through the
  preload bridge.
- Narrow windows hide secondary information; they never cover the terminal.
- Proposed ([RFC 0010](docs/rfcs/0010-security-and-privacy.md)): the local terminal never needs an account; secrets
  never leave the keychain; nothing leaves the device unless the person turns it on; AI runs nothing without approval
  by default.

## Repository layout

```text
src/                   # React interface: App.tsx (workspace), App.css (themes, layout), main.tsx
public/                # favicon and static files
electron-main.cjs      # Electron main process
electron-preload.cjs   # preload bridge exposed to the page
docs/                  # RFCs, status, roadmap, guides (see docs/README.md)
CLAUDE.md              # working rules for Claude and developers
```

## Current status (25 December 2026)

The visual prototype is built; the production build and lint pass. The Electron window has not been launched on Linux
yet, and there is no real shell. Details: [`docs/status.md`](docs/status.md); next: [`docs/roadmap.md`](docs/roadmap.md).

## Development

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. Electron, checks and a walkthrough: [development guide](docs/development/guide.md).

## Documentation

Start at [`docs/README.md`](docs/README.md).
