# RFC 0011: VS Code Extensions

- **Status**: Proposed (25 December 2026)
- **Module**: Extensions (VS Code extension compatibility)
- **Needs**: RFC 0002 (a real shell), RFC 0010 (extensions run code)
- **Updated**: 25 December 2026

## 1. Summary

Orbit Terminal accepts VS Code extensions, so people can bring the themes and tools they already use. VS Code is a code
editor and its extension interface (the `vscode` API) is very large; most of it is about editing files, which a terminal
does not do. Orbit Terminal therefore supports the **part of that interface that makes sense in a terminal**, says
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
  **Does not work in Orbit**, checked from its `package.json` before it is installed.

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
  Orbit Terminal through messages.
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

*Not yet:* everything. Level 1 can start before the real terminal (themes only change colours); levels 2 and 3 need
RFC 0002's backend.

## 4. Decisions

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| Support the terminal-relevant part of the VS Code API, not all of it | Full compatibility means building a code editor (as Eclipse Theia did); out of scope for a terminal. |
| Open VSX and `.vsix` files only | The Visual Studio Marketplace's terms forbid use outside Microsoft's products. |
| Extension code in its own process | Crashes and slow extensions cannot freeze the terminal; the window stays locked down (RFC 0002). |
| Show compatibility before install | People know if an extension will work before trying it. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Webviews (extension panels with their own HTML) | Later, in a sandboxed frame, if popular terminal extensions need them. |
| An Orbit extension format of our own | Not proposed: reuse VS Code's so the ecosystem comes for free. |
| The other direction: Orbit inside VS Code | Proposed in [RFC 0012](0012-orbit-for-vs-code.md). |
