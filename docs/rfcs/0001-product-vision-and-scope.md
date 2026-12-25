# RFC 0001: Product Vision and Scope

- **Status**: Accepted; phases 1 to 4 built (25 December 2026)
- **Module**: Whole product
- **Updated**: 25 December 2026

## 1. Summary

Orbit Terminal (working name) is a desktop terminal emulator for Linux, redesigned around a dense workspace: tabs,
split panes and a panel that shows what is running in the session. The first phase is a visual prototype that settles
the layout and the interactions before any real shell is connected. Decided on 25 December 2026: make it AI-first and
offer it as a service people sign in to and continue from any device (RFCs 0005 to 0010).

## 2. Specification

- Orbit Terminal is the **emulator**, the window people type into. The shell (Bash, Zsh) is a separate program that runs
  inside it; Orbit Terminal does not replace the shell ([glossary](../glossary.md)).
- The application opens straight into a usable terminal workspace: no welcome screen, no setup wizard.
- Everything a person needs while working (tabs, panes, running processes, session figures) is visible in one window
  without overlapping the terminal text.
- The product is built in phases:
  1. **Visual prototype** (this phase): the full interface with mocked responses. It must never pretend to run real
     commands.
  2. **Real terminal**: a pseudo-terminal backend and a real terminal renderer ([RFC 0002](0002-architecture-and-technology.md)).
  3. **Daily use**: shortcuts, command history ([RFC 0006](0006-command-history.md)), git
     ([RFC 0007](0007-version-control.md)), the AI assistant with your own key or a local model
     ([RFC 0008](0008-ai-assistant-agents-and-mcp.md)), VS Code extensions ([RFC 0011](0011-vs-code-extensions.md)), saved
     sessions, profiles, SSH.
  4. **Orbit service**: sign-in ([RFC 0005](0005-accounts-and-sign-in.md)), sync and live sessions across
     devices ([RFC 0009](0009-sync-and-sessions-across-devices.md)), code hosts, hosted AI. Order: [roadmap](../roadmap.md).
- **The local terminal never needs an account**. Everything that needs a server is added on top of it; the
  safety and privacy rules for that are in [RFC 0010](0010-security-and-privacy.md).
- Linux is the first platform and the one tested daily. macOS and Windows builds come from the same code; system
  differences stay in a few small modules (RFC 0002).

## 3. Implementation

- *Built (24 December 2026):* the visual prototype: workspace ([RFC 0003](0003-terminal-workspace.md)), design and
  themes ([RFC 0004](0004-design-themes-and-layout.md)), Electron shell ([RFC 0002](0002-architecture-and-technology.md)).
- *Built (25 December 2026):* phase 2, the real terminal (RFC 0002); phase 3, daily use: shortcuts, history, git, the AI
  assistant and agents (RFCs 0003, 0006, 0007, 0008); phase 4, the Orbit service: sign-in, sync, live sessions and the
  web client (RFCs 0005, 0009).
- *Built (25 December 2026):* profiles and SSH hosts in the tab model (RFC 0003).
- *Built (25 December 2026):* builds for macOS and Windows from the same code (RFC 0002).
- *Not yet:* VS Code extensions (RFC 0011) and Orbit for VS Code (RFC 0012); the macOS and Windows builds tried on
  those systems.

**Where the code lives**

- The whole project is at the root of the `eterminal` repository (moved up from `terminal-redesign/` on 25 December 2026). Layout: [README](../../README.md#repository-layout).

## 4. Decisions

| Decision | Detail |
|---|---|
| Prototype first (24 December 2026) | Build the interface with mocked responses before choosing the terminal backend, so the layout can change cheaply. |
| Emulator, not shell (24 December 2026) | Orbit Terminal is the visual layer only; it runs the person's existing shell. Background: the study notes in [references](../references.md). |
| Desktop app first (25 December 2026) | The desktop app comes before the VS Code extension (RFC 0012). |

| AI-first (25 December 2026) | AI built into every tab, with agents, MCP and skills (RFC 0008). Built. |
| Offered as a service, account optional (25 December 2026) | Sign-in, sync and live sessions across devices (RFCs 0005, 0009); the local terminal works without them. Built. |
| macOS and Windows builds (25 December 2026) | Built from the same code, Linux first; answers the open question on platforms after Linux. The web client covers phones and other machines (RFC 0009). |

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| Accepts VS Code extensions | The terminal-relevant part, from Open VSX (RFC 0011). |
| Orbit for VS Code | An extension that brings history, AI, sync and live sessions into VS Code's terminal, sharing code with the desktop app (RFC 0012). |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| The product name | "Orbit Terminal" is in the README, `package.json` and the window title, but the code still says "Terminal Studio" in places (welcome line, brand button, the preload's `terminalStudio` object). Who chose the name and why is not recorded. Proposal: decide on one name and record it here. |
| Business model | Local terminal free; sync, relay and hosted AI possibly paid (RFC 0009). Not decided. |
