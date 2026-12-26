# RFC 0011: VS Code Extensions

- **Status**: Accepted; built (26 December 2026)
- **Module**: Extensions (VS Code extension compatibility)
- **Needs**: RFC 0002 (a real shell), RFC 0010 (extensions run code)
- **Updated**: 26 December 2026

## 1. Summary

Eloterm accepts VS Code extensions, so people can bring the themes and tools they already use. VS Code is a code
editor and its extension interface (the `vscode` API) is very large; most of it is about editing files, which a terminal
does not do. Eloterm therefore supports the **part of that interface that makes sense in a terminal**, says
clearly which extensions work, and installs them from Open VSX.

## 2. Specification

**What "accepts VS Code extensions" means here**

| Level | What works | Examples |
| --- | --- | --- |
| **1. Declarative** (no extension code runs) | Colour themes (mapped to the interface and the 16 terminal colours, RFC 0004), icon themes, keyboard shortcut sets, terminal profiles (`contributes.terminal.profiles`). | Dracula, One Dark Pro, Catppuccin |
| **2. Terminal extensions** (extension code runs) | Commands, settings, status bar items, notifications and quick picks, creating and writing to terminals, terminal profile and link providers, output channels. | Task runners, link openers, terminal helpers |
| **3. AI extensions** | Extensions that add MCP servers or language-model tools, made available to the assistant and agents (RFC 0008). | MCP server packs |
| **Not supported** | Anything that needs the editor: text documents and editors, language servers, debuggers, notebooks, source-control views, and webviews at first. | Language support, debuggers |

- An extension that calls an unsupported part of the API gets a clear error, not a silent failure.
- Each extension's page in **Extensions** shows its level: **Works**, **Works in part** (with what is missing) or
  **Does not work in Eloterm**, checked from its `package.json` before it is installed.

**Where extensions come from**

- **Open VSX** (open-vsx.org, run by the Eclipse Foundation), the open registry used by VSCodium, Eclipse Theia and
  Gitpod. **Not** the Visual Studio Marketplace: its terms allow its extensions to be used only with Microsoft's own
  products.
- A `.vsix` file chosen by the person (**Install from file**).
- Some popular extensions are licensed for Microsoft's VS Code only (for example Pylance, Remote - SSH, GitHub Copilot)
  and are never offered, even if a copy is found elsewhere.

**How extension code runs**

- In an **extension host**: a separate Node.js process started by the Electron main process, never in the window
  (RFC 0002). It provides a `vscode` module that implements the supported part of the API and talks to the rest of
  Eloterm through messages.
- An extension starts only when one of its activation events happens (`onCommand`, `onStartupFinished`, …), as in VS Code.
- A crashing extension takes down only the extension host, which restarts; the terminal keeps running.

**Safety** (rules in RFC 0010)

- An extension runs with the person's permissions, like in VS Code. Installing shows the publisher, whether Open VSX
  verified them, and what the extension asks to do; installing from a file warns that the source is unknown.
- Open VSX signatures are checked before install.
- Extensions get nothing from private tabs, and cannot read history, AI conversations or tokens except
  through the supported API.
- Extensions and their settings sync with the person's other devices when sync is on (RFC 0009); the code is installed
  again from Open VSX on each device.

## 3. Implementation

*Built (26 December 2026):*

- **Extensions panel** (rail button, View → Extensions, Ctrl+Shift+X). Search Open VSX; each result opens a page with
  the publisher, whether Open VSX verified them, the licence and the verdict (**Works**, **Works in part** with what is
  missing, **Does not work in Eloterm**), read from the package.json Open VSX publishes, before anything is installed.
  Install, turn on and off, uninstall; run an extension's commands; open its terminal profiles; read its output
  channels and the extension host's log. **Install from a file** warns first that the source is unknown.
- **Compatibility** from package.json (`electron/extensions/manifest.cjs`): the supported `contributes` parts by level,
  the editor-only parts that make an extension "in part" or "does not work", web-only extensions, and a list of
  extensions licensed for Microsoft's VS Code only, which are never offered or installed (Pylance, Remote, Copilot,
  C/C++, C# Dev Kit, Live Share, IntelliCode). An extension that does not work is refused at install, with the reason.
- **Packages**: `.vsix` files are read by a small zip reader (stored and deflated entries; unsafe names refused), unpacked
  into `extensions/` in the data folder with an index of source, verification and state; `%key%` texts are filled from
  `package.nls.json`.
- **Open VSX**: search, details, the manifest, and the download, checked against the SHA-256 Open VSX publishes; a
  mismatch installs nothing. The registry address is a setting (`extensions.registry`) for a self-hosted Open VSX.
- **Level 1**: colour themes become terminal colour schemes (the 16 colours, background, foreground, cursor,
  selection) and set Eloterm's colour names (canvas, surfaces, text, lines, accent, warning, danger) when the theme's
  variant matches the window's; they are listed under **From extensions** in Settings → Appearance. Theme files with
  comments, trailing commas and `include` are read. Terminal profiles are listed in the panel and open as tabs.
  Keyboard shortcuts for an extension's commands are bound when they are a single combination with Ctrl, Alt or Cmd.
- **Level 2**: the extension host (`electron/extensions/host.cjs`), a separate process started with
  `ELECTRON_RUN_AS_NODE` from the main process, never the window. Activation events `*`, `onStartupFinished`,
  `onCommand`, `onTerminalProfile`, `onLanguageModelTool`, `onMcpCollection`, and those implied by `contributes`. The
  `vscode` module (`electron/extensions/vscode-api.cjs`): commands; messages with buttons, quick picks and input boxes
  (asked in the window, one at a time, with the extension's name); status bar items (in Eloterm's status bar, hidden in
  narrow windows); output channels and log channels; `withProgress` and status messages; terminals as Eloterm host
  sessions (`createTerminal`, `sendText`, `show`, `dispose`, `terminals`, open and close events), with the extension's
  environment variables; terminal profile providers; settings from `contributes.configuration`, changed with `update`
  and synced; `globalState`, `workspaceState` and `secrets` (in the keychain as `ext.<extension>.<key>`, never other
  names); `workspace.fs` for files; `env` (clipboard, `openExternal` for web and mail links only, `isTelemetryEnabled`
  always false); `extensions.getExtension`; `Uri`, `EventEmitter`, `Disposable`, cancellation and the enums.
  `languages`, `debug`, `notebooks`, `scm`, `tests`, `tasks`, `comments`, `chat`, text editors and webviews throw an
  error that names the missing part. A crash ends only the extension host, which starts again after a second; after
  more than three crashes in a minute it stays stopped and the panel says why.
- **Level 3**: tools from `lm.registerTool` with `contributes.languageModelTools`, and MCP servers from
  `lm.registerMcpServerDefinitionProvider`, join the assistant's and agents' tools (RFC 0008). Each use asks first, as
  for the person's own MCP servers.
- **Sync**: extensions installed from Open VSX and their settings sync with the person's settings (RFC 0009); another
  device lists them under **From your other devices**, and each is downloaded there only when the person chooses it.

*Not yet:* checking Open VSX's signatures (the `.sigzip` signed with `vsce-sign`); only the published SHA-256 is
checked today. Drawing icon themes; terminal link providers; terminals drawn by the extension (`pty`); `when` clauses
and two-step key chords; webviews; extension packs installed in one step. macOS and Windows are untested.

**Where the code lives**: `electron/extensions/` (`zip.cjs`, `manifest.cjs`, `themes.cjs`, `store.cjs`, `openvsx.cjs`,
`manager.cjs`, `host.cjs`, `vscode-api.cjs`), `electron/features/extensions.cjs` (the window's channels and questions),
`src/components/ExtensionsPanel.tsx`, `src/components/ExtensionPrompt.tsx`, extension schemes in `src/theme.ts`, status
bar items in `src/components/StatusBar.tsx`; the assistant's side in `electron/ai/mcp.cjs` and
`electron/features/ai.cjs`. Tests: `tests/extensions.unit.test.cjs` (packages, compatibility, themes, the store, Open
VSX against a fake registry, and a real extension host running a sample extension, its errors and a crash).

## 4. Decisions

| Decision | Detail |
|---|---|
| Support the terminal-relevant part of the VS Code API, not all of it (25 December 2026) | Full compatibility means building a code editor (as Eclipse Theia did); out of scope for a terminal. |
| Open VSX and `.vsix` files only (25 December 2026) | The Visual Studio Marketplace's terms forbid use outside Microsoft's products. |
| Extension code in its own process (25 December 2026) | Crashes and slow extensions cannot freeze the terminal; the window stays locked down (RFC 0002). |
| Show compatibility before install (25 December 2026) | People know if an extension will work before trying it. |
| Refuse what does not work (26 December 2026) | An extension whose verdict is "Does not work in Eloterm" is not installed, from Open VSX or from a file: it would only take space and run code for nothing. |
| A theme sets window colours only when its variant matches (26 December 2026) | Extension themes have one variant. Their terminal colours always apply; their window colours apply only when the window is in the same variant, so a light window never gets half a dark theme, and components still use Eloterm's colour names (RFC 0004). |
| Synced extensions are offered, not installed (26 December 2026) | Another device lists them; each is downloaded when the person chooses it, so nothing is fetched or run without a step on that device (RFC 0010). |
| The SHA-256 now, signatures next (26 December 2026) | The published SHA-256 catches a damaged or swapped download from a mirror; checking Open VSX's `vsce-sign` signatures needs its signing format and key, and is the next step. |
| Shortcuts with a modifier only (26 December 2026) | An extension's shortcut without Ctrl, Alt or Cmd would take keys from the shell; those, and chords, are not bound. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Webviews (extension panels with their own HTML) | Later, in a sandboxed frame, if popular terminal extensions need them. |
| An Eloterm extension format of our own | Not proposed: reuse VS Code's so the ecosystem comes for free. |
| The other direction: Eloterm inside VS Code | Proposed in [RFC 0012](0012-eloterm-for-vs-code.md). |
