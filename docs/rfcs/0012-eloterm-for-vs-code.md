# RFC 0012: Eloterm for VS Code

- **Status**: Accepted; built (26 December 2026): history, sync, `@eloterm` (with VS Code's models or the person's
  Eloterm AI settings), the history and skills tools, MCP servers, sign-in (with VS Code's GitHub or Microsoft account,
  or a code) and live sessions; runs in VS Code 1.144; published on Open VSX as `agneliox.eloterm` 0.1.0 (26 December 2026);
  not yet on the Visual Studio Marketplace
- **Module**: Eloterm for VS Code (an extension that brings Eloterm's services into VS Code's terminal)
- **Needs**: RFC 0005, 0006, 0008, 0009 (the features it carries); RFC 0010 (rules)
- **Updated**: 26 December 2026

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

**Shared code.** The extension and the desktop app share the parts that do not depend on a window. They stay where
they are in the desktop app (`electron/lib`, `electron/ai`, `electron/features`), and the extension's build bundles the
files it uses into one file, so both always run the same code (decided 26 December 2026, in place of the
`packages/` folders first proposed):

```text
electron/lib, electron/ai, electron/features   history store, secret filters, account client, encryption, the
                                               relay viewer, prompts (shared, unchanged)
apps/vscode                                    this extension: its own code, its manifest, its build
```

**History on the same computer.** The extension records into the desktop app's history database on the computer
(`history.sqlite` in Eloterm's data folder, RFC 0006), so the desktop app's search, marks and sync see VS Code's
commands too. Recording is asked once, in VS Code (`eloterm.history.enabled`).

## 3. Implementation

Built on 26 December 2026, in `apps/vscode/`:

- **History.** VS Code's shell-integration events (`onDidStartTerminalShellExecution`, `onDidEndTerminalShellExecution`)
  record each command with its folder, exit code, duration and terminal name into the desktop app's `HistoryStore`. Only
  command lines VS Code is at least medium-sure of are kept; a command starting with a space is never kept; secrets are
  masked, or the command is not kept when `eloterm.history.secretAction` is `drop` (RFC 0010). The output of a running
  command is read in memory only, for `/explain`, and never saved. **Eloterm: Search history** (Ctrl+Alt+R in the
  terminal) is a quick pick over the history; the chosen command goes on the line of the active terminal, not run.
- **`@eloterm` in chat.** A chat participant with `/explain` (the last failed command, its exit code and output),
  `/command` (a command from words, with recent commands as context) and questions about the history. It answers with
  the model the person picked in VS Code's chat or, when `eloterm.chat.models` is `eloterm`, with their Eloterm AI
  settings: the provider and model chosen in the Eloterm app (a model per task included), with the app's keys read
  from the system keychain for each request and never copied, or Eloterm AI through this editor's sign-in. The prompts
  are the desktop app's (`MODES`), and history and output are sent masked and wrapped as data (RFC 0008). Commands
  come back in code blocks for the person to run.
- **Tools for VS Code's agents** (`lm.registerTool`), read only: `eloterm_history` searches the history (masked), and
  `eloterm_skills` lists the person's Eloterm skills, personal and the open folder's, or gives one skill's
  instructions.
- **MCP servers.** Through `lm.registerMcpServerDefinitionProvider`: Eloterm's own MCP server (the person's terminals,
  with RFC 0008's approval rules) when the Eloterm app is installed, and the stdio servers from the desktop app's
  settings that need no secret. Servers whose values are in the keychain are left out, so no secret reaches VS Code.
- **Sign-in.** **Eloterm** in VS Code's Accounts menu (`authentication.registerAuthenticationProvider`) offers three
  ways: the GitHub account VS Code already has, the Microsoft account VS Code already has (VS Code asks the person to
  allow Eloterm to use it), or any other way with a code in the browser, shown in a notification (open the page, copy
  the code). The Eloterm service accepts VS Code's GitHub or Microsoft sign-in only when VS Code's own application was
  given it (RFC 0005), so another application's token signs no one in. The device token is kept in VS Code's secret
  storage (the system keychain); VS Code is given the account's name, never the token. The server is `eloterm.server`,
  else the desktop app's setting, else Eloterm's.
- **Sync.** **Eloterm: Turn on sync** runs the desktop app's sync engine in the extension for command history, end to
  end encrypted. A new account gets a sync key, shown once as the recovery key with a button to copy it; an account
  that already syncs from another device asks for its recovery key or a pairing code (**Eloterm: Enter recovery key or
  pairing code**). It syncs a few seconds after each recorded command and every two minutes; signing out turns it off.
  The sync key is in VS Code's secret storage. Settings are left to VS Code's own Settings Sync, and `@eloterm`
  conversations are VS Code's, so they do not sync. When the desktop app on the same computer also syncs, both share
  one history database, and each entry is sent once.
- **Live sessions.** **Eloterm: Attach to session** lists the sessions of this computer's Eloterm host (the extension
  never starts a host) and, when signed in, the person's other machines; a session opens as a VS Code terminal tab
  through an extension terminal (`createTerminal({ pty })`). Typing takes control and the session follows the tab's
  size, as in RFC 0013; closing the tab only stops viewing. Other machines open through the relay with the desktop app's
  viewer, end-to-end encrypted, after that machine allows this editor; the editor's identity and pinned keys are kept in
  the extension's storage (RFC 0009).
- **Works without an account**: history, Search history, `@eloterm`, the tool and the MCP servers need none; sync and
  live sessions do.
- **Build.** `npm run vscode:build` bundles `apps/vscode/src` and the shared files it uses into
  `apps/vscode/dist/extension.js` with rolldown; `npm run vscode:package` makes the `.vsix`. It needs VS Code 1.101 or
  newer (its Node.js has `node:sqlite`); in an editor without it, history is turned off with a message and the rest
  works.
- **Tests.** `tests/vscode.unit.test.cjs` runs the extension against a stand-in for the `vscode` module: history
  recording, the question asked once, masking and `drop`, Search history, `@eloterm` prompts, the tool, MCP servers
  without secrets, `@eloterm` with the person's Eloterm AI settings (a local model through a fake Ollama), the skills
  tool, sign-in against a real Eloterm server (by code, and with VS Code's GitHub and Microsoft accounts
  against fake GitHub and Microsoft servers, refusing other applications' tokens), sync to a second device with the
  recovery key, and the session terminal. `tests/vscode.e2e.cjs` (`npm run test:vscode`) runs it in a real VS Code, as a
  separate instance with temporary folders: it activates, its commands are registered, a command run in a real
  terminal with VS Code's shell integration is recorded with its folder and exit code, VS Code's AI lists and calls the
  tools, and the Accounts entry answers. Passed in VS Code 1.144.1 (Node 24.22.1) on 26 December 2026. That run found
  that VS Code gives the folder on the terminal rather than on each command, so the recorder reads it there.

*Not yet:*

- Running it in the editors built from VS Code (VSCodium, Cursor, Windsurf, Theia); macOS and Windows.
- Publishing on the Visual Studio Marketplace: waits for the owner's `agneliox` publisher and an Azure DevOps token.
  Azure DevOps's sign-up does not list Mozambique, so the owner is finding another way (26 December 2026). Until then
  VS Code users install the `.vsix` from `npm run vscode:package` by hand. Open VSX is done: `agneliox.eloterm` 0.1.0
  was published on 26 December 2026 (https://open-vsx.org/extension/agneliox/eloterm).
- Sign-in with VS Code's GitHub and Microsoft accounts against the real GitHub and Microsoft (tested against fakes).
- Starting a session from VS Code (`eloterm new` or the app starts one).

**Where the code lives**

```text
apps/vscode/README.md             the extension's page: what it does, settings, build, publishing
apps/vscode/LICENSE               the extension's licence (MIT)
apps/vscode/package.json          the manifest: commands, Ctrl+Alt+R, settings, the Accounts entry, @eloterm, the tool, MCP
apps/vscode/rolldown.config.mjs   the bundle (vscode and Electron left out)
apps/vscode/src/extension.cjs     activate: wires the parts; Attach to session
apps/vscode/src/history.cjs       recording from shell-integration events, Search history
apps/vscode/src/chat.cjs          @eloterm (VS Code's models or Eloterm AI), the eloterm_history and eloterm_skills tools
apps/vscode/src/mcp.cjs           MCP server definitions
apps/vscode/src/account.cjs       the authentication provider over the desktop app's account client; the three ways to sign in
apps/vscode/src/sync.cjs          sync: the desktop app's sync engine for history, and its commands
apps/vscode/src/sessions.cjs      the extension terminal for a session; this computer's host and the relay as sources
tests/vscode.unit.test.cjs        the tests
```

## 4. Decisions

| Decision | Detail |
|---|---|
| Desktop app first (25 December 2026) | The owner chose to build the desktop app's real terminal before this extension. The extension starts once the desktop app has shipped its history and AI. |
| A companion, not a replacement (26 December 2026) | The desktop app keeps the full workspace; the extension carries the services. |
| Shared code stays in place, bundled (26 December 2026) | Instead of moving code into `packages/`, the extension's build bundles the desktop app's own files. Both run the same code, nothing moves for the app, and the restructure is no longer needed. |
| Use VS Code's own interfaces, never patch VS Code (26 December 2026) | Shell integration events, extension terminals, an authentication provider, a chat participant, a language-model tool and an MCP provider; nothing that breaks on VS Code updates. |
| One history per computer (26 December 2026) | VS Code's commands go into the desktop app's history database, so both see the same history. |
| The extension syncs history itself (26 December 2026) | It runs the desktop app's sync engine, so history follows the person without the Eloterm app. Only history: VS Code's Settings Sync keeps VS Code's settings, and conversations in VS Code's chat are VS Code's. |
| Sign-in with VS Code's own GitHub and Microsoft accounts (26 December 2026) | The service accepts only what VS Code's applications were given (RFC 0005); a code in the browser covers every other way to sign in. |
| VS Code's models for `@eloterm` by default, the person's Eloterm AI on request (26 December 2026) | The model picked in VS Code's chat answers unless `eloterm.chat.models` says `eloterm`; then the Eloterm app's provider and model answer, with keys read from the system keychain for each request, so no key is copied into VS Code's settings or storage (RFC 0010). |
| Skills as a read-only tool (26 December 2026) | VS Code's agents can list and read the person's skills; nothing in VS Code can change them. |
| Secrets stay where they are (26 December 2026) | The account token is in VS Code's secret storage and never given to VS Code's other parts; MCP servers that need keychain values are not offered (RFC 0010). |
| The extension never starts an Eloterm host (26 December 2026) | The host's terminal library is built for the Eloterm app, not VS Code's Node.js; sessions are started by the app or `eloterm new`. |

| MIT licence for the extension (26 December 2026) | Chosen by the owner; `apps/vscode/LICENSE`. The rest of the repository has no licence yet. |
| Publish on both the Visual Studio Marketplace and Open VSX, once the owner's accounts exist (26 December 2026) | Reaches VS Code and the editors built from it. The owner sets up the publisher accounts and tokens; until then the `.vsix` can be installed by hand. |
| Open VSX first (26 December 2026) | Published `agneliox.eloterm` 0.1.0 on Open VSX while the Visual Studio Marketplace waits for an Azure DevOps account; Open VSX needs none. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| JetBrains IDEs and other editors | Same idea through their plugin systems, later, if the VS Code extension proves the demand. |
