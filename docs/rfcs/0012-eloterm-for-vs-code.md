# RFC 0012: Eloterm for VS Code

- **Status**: Proposed (25 December 2026); comes after the desktop app (decided 25 December 2026)
- **Module**: Eloterm for VS Code (an extension that brings Eloterm's services into VS Code's terminal)
- **Needs**: RFC 0005, 0006, 0008, 0009 (the features it carries); RFC 0010 (rules)
- **Updated**: 25 December 2026

## 1. Summary

RFC 0011 brings VS Code extensions into Eloterm. This RFC proposes the other direction: an **Eloterm extension
for VS Code** that adds Eloterm's command history, AI, sign-in, sync and live sessions to the terminal people already
use inside VS Code (and the editors built from it). It reaches developers where they work, without asking them to
switch apps. It is a companion to the desktop app, built on the same shared code, not a replacement for it.

## 2. Specification

**What it brings, and the VS Code interface each part uses**

| Eloterm feature | In VS Code | VS Code interface |
| --- | --- | --- |
| Command history (RFC 0006) | Records commands run in VS Code's terminal with folder, exit code and duration; **Eloterm: Search history** puts a command back on the line. | Shell integration events: `window.onDidStartTerminalShellExecution`, `onDidEndTerminalShellExecution`; `terminal.shellIntegration` |
| Sign-in (RFC 0005) | **Eloterm** in the Accounts menu; GitHub and Microsoft sign-in reuse the account VS Code already has. | `authentication.registerAuthenticationProvider`, `authentication.getSession` |
| Secrets (RFC 0010) | Tokens and keys in VS Code's secret storage, which uses the system keychain. | `ExtensionContext.secrets` |
| Sync (RFC 0009 part A) | History and AI conversations shared with the desktop app and other devices, end-to-end encrypted. VS Code's own Settings Sync is left alone. | The shared sync client (below) |
| Live sessions (RFC 0009 part B) | **Eloterm: Attach to session** opens a session running on an Eloterm host as a VS Code terminal tab. | `window.createTerminal({ pty })` (extension terminals) |
| AI (RFC 0008) | `@eloterm` in VS Code's chat: explain the last failure, a command from words, ask about the session's history. Eloterm's MCP servers and skills offered to VS Code's AI. | `chat.createChatParticipant`, `lm.registerTool`, `lm.registerMcpServerDefinitionProvider` |

**What it does not do**

- No process panel, custom layout or Eloterm themes: VS Code owns its window. Those stay desktop-app features
  (RFC 0003, RFC 0004).
- No git features: VS Code already has them (RFC 0007 is desktop only).
- No AI provider of its own when the person already uses VS Code's: `@eloterm` uses the models VS Code offers
  (`lm.selectChatModels`) or the person's Eloterm settings, their choice.

**Rules**

- Works without an Eloterm account: history and `@eloterm` with the person's own models work locally; only sync and live
  sessions need sign-in (as in RFC 0005).
- Follows RFC 0010 unchanged: nothing leaves the device until turned on; secret filters before saving or sending; AI
  runs no command without approval (VS Code's chat shows commands for the person to run).
- Published on both the **Visual Studio Marketplace** (for VS Code) and **Open VSX** (for VSCodium, Cursor, Windsurf,
  Theia and others). Publishing our own extension to Microsoft's marketplace is allowed; the restriction in RFC 0011 is
  about using its extensions outside VS Code.

**Shared code.** The extension and the desktop app share the parts that do not depend on a window:

```text
packages/core       history store and secret filters (RFC 0006, 0010)
packages/sync       account client, encryption, sync (RFC 0005, 0009)
packages/ai         provider layer, MCP client, skills (RFC 0008)
packages/session    Eloterm host and relay client (RFC 0009 part B)
apps/desktop        the Electron app (today's repository root)
apps/vscode         this extension
```

## 3. Implementation

*Not yet:* everything. The shared packages above do not exist yet; today all code is in one Electron app (RFC 0002).

## 4. Decisions

| Decision | Detail |
|---|---|
| Desktop app first (25 December 2026) | The owner chose to build the desktop app's real terminal before this extension. The extension starts once the desktop app has shipped its history and AI. |

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| A companion, not a replacement | The desktop app keeps the full workspace; the extension carries the services. |
| One codebase with shared packages | History, sync, AI and session code written once, used by both. |
| Use VS Code's own interfaces, never patch VS Code | Shell integration events, extension terminals, chat participants; nothing that breaks on VS Code updates. |
| Publish on both the Visual Studio Marketplace and Open VSX | Reaches VS Code and the editors built from it. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| When to restructure into shared packages | When the second client (this extension) starts; moving files earlier changes nothing for people. |
| JetBrains IDEs and other editors | Same idea through their plugin systems, later, if the VS Code extension proves the demand. |
