# Eloterm for VS Code

Eloterm's command history, `@eloterm` in chat, sign-in and live sessions in VS Code's terminal. It is a companion to
the Eloterm desktop app and uses the app's own code. Design and rules: [RFC 0012](../../docs/rfcs/0012-eloterm-for-vs-code.md).

## What it does

- **History.** Commands you run in VS Code's terminal are recorded with their folder, exit code and duration, in the
  same history the Eloterm app keeps on this computer. You are asked once. Secrets are masked, and a command starting
  with a space is not recorded. **Eloterm: Search history** (Ctrl+Alt+R in the terminal, Cmd+Alt+R on a Mac) puts a
  command back on the line without running it. It needs VS Code's shell integration, which is on by default.
- **`@eloterm` in chat.** `/explain` explains your last failed command, `/command` writes a command from words, and you
  can ask about your history. It answers with the model you picked in VS Code's chat, or with your Eloterm AI settings
  (`eloterm.chat.models`), and never runs anything.
- **For VS Code's agents.** The `eloterm_history` tool searches your history and `eloterm_skills` reads your Eloterm
  skills. Eloterm's MCP servers are offered too: your terminals, when the Eloterm app is installed, and the MCP servers
  from the app's settings that need no secret.
- **Sign-in.** **Eloterm** appears in the Accounts menu: sign in with the GitHub or Microsoft account VS Code already
  has, or any other way with a code shown in a notification. The device token stays in VS Code's secret storage.
- **Sync.** **Eloterm: Turn on sync** syncs your history with your other devices, end-to-end encrypted. Keep the
  recovery key it shows; on a device whose account already syncs, enter that key or a pairing code.
- **Live sessions.** **Eloterm: Attach to session** opens a session running in the Eloterm app, or on another of your
  machines once you are signed in, as a terminal tab. Closing the tab only stops viewing; the session keeps running.

Without an account you still get history, Search history, `@eloterm`, the tools and the MCP servers.

## Settings

| Setting | What it does |
| --- | --- |
| `eloterm.history.enabled` | Record commands. Empty: ask once. |
| `eloterm.history.secretAction` | `mask` (default) masks a secret in a command; `drop` keeps nothing from that command. |
| `eloterm.server` | The Eloterm service for sign-in, sync and live sessions. Empty uses the Eloterm app's setting. |
| `eloterm.sync.enabled` | Sync history (turn it on with **Eloterm: Turn on sync**). |
| `eloterm.chat.models` | `vscode` (default): the model picked in VS Code's chat answers `@eloterm`; `eloterm`: your Eloterm AI settings. |

## Build

From the repository root:

```bash
npm run vscode:build
```

This bundles `src/` and the app's shared files into `dist/extension.js`. To try it, open this folder in VS Code and
press F5. To make a `.vsix`:

```bash
npm run vscode:package
```

Tests: `tests/vscode.unit.test.cjs`, run by `npm test`; `npm run test:vscode` runs the extension in the VS Code
installed on this computer, as a separate instance with temporary folders.

## Install

In VSCodium, Cursor, Windsurf, Theia and other editors that use Open VSX, search for **Eloterm** in Extensions, or
open https://open-vsx.org/extension/agneliox/eloterm.

In VS Code, until it is on the Visual Studio Marketplace, install the package with **Extensions → … → Install from VSIX…** and pick
`apps/vscode/eloterm-0.1.0.vsix` (made by `npm run vscode:package`), or:

```bash
code --install-extension apps/vscode/eloterm-0.1.0.vsix
```

## Publishing

Open VSX: published (0.1.0, 26 December 2026). Visual Studio Marketplace: not yet.

Both need a publisher account named `agneliox` and its token: a personal access token from Azure DevOps for the
Visual Studio Marketplace, and an access token from open-vsx.org for Open VSX. Run them from `apps/vscode/` after
`npm run vscode:build`.

Visual Studio Marketplace:

```bash
npx @vscode/vsce publish --no-dependencies
```

Open VSX (VSCodium, Cursor, Windsurf, Theia):

```bash
npx ovsx publish --no-dependencies -p <token>
```

## Licence

MIT: see [LICENSE](LICENSE).
