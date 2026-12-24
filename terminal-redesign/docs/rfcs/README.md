# Orbit Terminal RFC index

Each RFC records one module or one cross-cutting area: what it is for, the specification, what is built and where
the code lives, the decisions taken (with dates) and the questions still open. The RFC is the source of truth for its
area; when code and RFC disagree, ask which one is right and fix the other in the same change.

Status words: **Accepted** (agreed; the implementation follows it) · **Proposed** (on the table, not agreed or not
built) · **Future** (waits for something outside our control).

## Foundations

| RFC | Title | Status |
| --- | --- | --- |
| [0001](0001-product-vision-and-scope.md) | Product Vision and Scope | Accepted (prototype phase) |
| [0002](0002-architecture-and-technology.md) | Architecture and Technology | Accepted; prototype built 24 Dec 2026; pseudo-terminal not yet |
| [0004](0004-design-themes-and-layout.md) | Design, Themes and Layout | Accepted; built 24 Dec 2026 |
| [0010](0010-security-and-privacy.md) | Security and Privacy (secrets, data leaving the device, AI permissions) | Proposed 25 Dec 2026; window rules built |

## Modules

| RFC | Module | Needs | Status |
| --- | --- | --- | --- |
| [0003](0003-terminal-workspace.md) | Terminal Workspace (tabs, panes, command input, process panel, status bar) | RFC 0002 backend for real output | Accepted; built as a prototype 24 Dec 2026, responses mocked |
| [0006](0006-command-history.md) | Command History | RFC 0002, 0010 | Proposed 25 Dec 2026 |
| [0007](0007-version-control.md) | Version Control (git, then GitHub and GitLab) | RFC 0002; 0005 for code hosts | Proposed 25 Dec 2026 |
| [0008](0008-ai-assistant-agents-and-mcp.md) | AI Assistant, Agents and MCP (providers, models, agents, MCP, skills) | RFC 0002, 0010; 0005 for hosted AI | Proposed 25 Dec 2026 |
| [0011](0011-vs-code-extensions.md) | VS Code Extensions (terminal-relevant part of the API, from Open VSX) | RFC 0002, 0010 | Proposed 25 Dec 2026 |

## Orbit service (proposed)

| RFC | Module | Needs | Status |
| --- | --- | --- | --- |
| [0005](0005-accounts-and-sign-in.md) | Accounts and Sign-in (GitHub, Google, Microsoft; later GitLab, Apple) | RFC 0010 | Proposed 25 Dec 2026 |
| [0009](0009-sync-and-sessions-across-devices.md) | Sync and Sessions Across Devices | RFC 0005, 0006, 0010 | Proposed 25 Dec 2026 |
| [0012](0012-orbit-for-vs-code.md) | Orbit for VS Code (history, AI, sign-in, sync and live sessions in VS Code's terminal) | RFC 0005, 0006, 0008, 0009 | Proposed 25 Dec 2026 |

## Open questions across RFCs

| Topic | Where |
| --- | --- |
| The product name: "Orbit Terminal" or "Terminal Studio" | [0001](0001-product-vision-and-scope.md) |
| Pseudo-terminal library (`node-pty` or `portable-pty`) and terminal renderer | [0002](0002-architecture-and-technology.md) |
| Session restoration; SSH sessions in the tab model | [0003](0003-terminal-workspace.md) |
| Following the system's light or dark theme | [0004](0004-design-themes-and-layout.md) |
| Business model: what is free and what is paid | [0001](0001-product-vision-and-scope.md), [0009](0009-sync-and-sessions-across-devices.md) |
| Build the account service or use a managed identity service; server stack | [0005](0005-accounts-and-sign-in.md), [0002](0002-architecture-and-technology.md) |
| Hosted AI; default provider; sandboxing agents | [0008](0008-ai-assistant-agents-and-mcp.md), [0010](0010-security-and-privacy.md) |
| VS Code extensions: webviews | [0011](0011-vs-code-extensions.md) |
| When to split into shared packages for the VS Code extension | [0012](0012-orbit-for-vs-code.md) |
| Cloud workspaces, or only the person's own machine as host | [0009](0009-sync-and-sessions-across-devices.md) |

## Writing an RFC

- **New module or new cross-cutting rule** → a new RFC with the next free number (`NNNN-short-title.md`), added to
  this index. A change inside an existing area → edit that RFC; never start a second RFC for the same area.
- Header: `Status`, `Module` (and `Needs` when it has prerequisites), `Updated` (date of the last real change).
- Sections, in this order, leaving out the ones that are empty: **1. Summary** (two or three sentences) ·
  **2. Specification** (what it does and the rules it must keep) · **3. Implementation** (what is built, with dates;
  *Not yet* items; *Where the code lives*) · **4. Decisions** (table *Decision | Detail*, each with its date;
  *Proposed* rows separately) · **5. Open questions**.
- Write for someone who did not hear the conversation: plain language, the real names of buttons and screens, dates as
  day month year.
