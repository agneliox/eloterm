# Implementation status

What runs today, how it is checked and what is still missing. Per-area detail (what is built, *Not yet* items and
where the code lives) is in each RFC's *Implementation* section ([index](rfcs/README.md)); the plan is in
[roadmap.md](roadmap.md).

Updated: 26 December 2026

## How it is checked

Before each commit: `npm run build` (TypeScript and the Vite build), `npm run lint` (oxlint) and `npm test`:
`tests/unit.test.cjs` (marks parser, secret filters, history store), `tests/git.unit.test.cjs` (git and code hosts), `tests/split.unit.test.cjs` (split layouts), `tests/updates.unit.test.cjs` (updates against a fake updater), `tests/legacy.unit.test.cjs` (settings, folders, keys and keychain entries from before the rename to Eloterm), `tests/ai.unit.test.cjs` (AI providers against local fakes, approval
rules, agent loop, context, skills), `tests/service.unit.test.cjs` (the Eloterm server: sign-in, devices, encrypted sync
between devices), `tests/remote.test.cjs` (live sessions through the relay with a real host), `tests/agents.test.cjs` (Eloterm's MCP server
with a real MCP client), `tests/host.test.cjs` (real Bash sessions on a pseudo-terminal in the Eloterm host) and
`tests/zsh.test.cjs` and `tests/fish.test.cjs` (real Zsh and Fish; skipped where they are not installed), and `tests/layout.test.cjs` (the real window: narrow widths hide rather than overlap; split panes tile the tab and resize). The smoke check (`npm run smoke`) opens the real Electron window and saves a
screenshot. `npm run test:e2e` (`tests/web.e2e.cjs`, not in `npm test`) runs two real desktop apps and a real browser
through an Eloterm server: passkey and code sign-in, sharing, approval and typing from the web client, and pairing a new browser by QR code. All passed on 25
December 2026. See [development/guide.md](development/guide.md#4-checks).

## Built and tested

| Area | State | RFC |
| --- | --- | --- |
| Real terminal: node-pty shells in the Eloterm host, xterm.js in the window, sessions that survive closing the window | Built; host tests and smoke check pass | [0002](rfcs/0002-architecture-and-technology.md) |
| Workspace: tabs and split panes with their own shells (Split & Move, up to eight per tab, resizable), the menu in the rail, private tabs, processes panel from `/proc`, status bar, find, shortcuts, menus, renaming and moving tabs, profiles and SSH hosts, saved layout, saved workspaces that sync | Built; checked in the real window | [0003](rfcs/0003-terminal-workspace.md) |
| Themes (follow the system, dark, light), terminal colour schemes and fonts, narrow layouts | Built; narrow layouts checked by `tests/layout.test.cjs` in the real window | [0004](rfcs/0004-design-themes-and-layout.md) |
| Command history: Bash, Zsh and Fish shell integration with consent, import from the shell, a retention limit, recording, search, delete, clear, marks, secret masking, private tabs | Built; host tests pass (Zsh 5.9 from an unpacked package) | [0006](rfcs/0006-command-history.md) |
| Updates from GitHub Releases with electron-updater: asked once, Help → Check for Updates, download and restart (AppImage, macOS, Windows), a release link for the .deb, a notice when the background process is older | Built; tested with a fake updater | [0002](rfcs/0002-architecture-and-technology.md) |
| Keychain, secret filters, Privacy page, no statistics collected | Built | [0010](rfcs/0010-security-and-privacy.md) |
| AI: Anthropic, OpenAI-compatible, Ollama and Gemini providers; a running Ollama found and offered on first use; assistant panel (ask, command from words, fix, explain, next-command chips, preview before sending); commit messages; agents in their own tab with approval modes and a log; MCP client; Eloterm as an MCP server for outside agents; skills; saved conversations; a model per task; agents in a bubblewrap sandbox; past agents with replay; Eloterm AI through the account | Built; tested against fake providers and a real local model (Ollama, qwen3.5) | [0008](rfcs/0008-ai-assistant-agents-and-mcp.md) |
| Eloterm service: account service with GitHub, Google, Microsoft, GitLab, Apple, company (OpenID Connect) and passkey sign-in (browser with PKCE, the eloterm:// link or loopback, or device code), linked providers, signed-in devices, sign-out, account deletion | Built; tested with the development sign-in, local fakes of GitHub, an OpenID Connect provider and Apple, a software authenticator, and the passkey page in Chromium | [0005](rfcs/0005-accounts-and-sign-in.md) |
| Sync, end-to-end encrypted (settings, history, AI conversations, skills; recovery key, pairing codes); live sessions through the relay with approval and pinned keys; pairing a phone with a QR code; web client with a phone layout; other machines opened as tabs in the desktop app; settings merged field by field | Built; tested between simulated devices, with a real host, in a real browser window (also at phone size), and in the real desktop window opening a second machine | [0009](rfcs/0009-sync-and-sessions-across-devices.md) |
| Version control: status bar, Changes panel, diffs, visible git actions, merge conflict help; GitHub and GitLab pull requests and checks with device sign-in | Built; local git tested on real repositories, code hosts against a local fake | [0007](rfcs/0007-version-control.md) |

## Not yet tested

- The packaged build on a machine other than the development one (the Linux AppImage and deb are built; the unpacked
  package runs here).
- The 0.1.0 Linux packages only run where glibc is 2.42 or newer (Ubuntu 26.04): elsewhere the window opens with no
  shell. Fixed in 0.1.1 (26 December 2026), whose native modules need glibc 2.34 ([RFC 0002](rfcs/0002-architecture-and-technology.md)).
- Installed builds 0.1.0 and 0.1.1 record no history: bash cannot read the shell-integration script inside the app's
  archive ("Not a directory" when a terminal opens). Fixed in 0.1.2 (26 December 2026) ([RFC 0006](rfcs/0006-command-history.md)).
- A real update from one published release to the next: 0.1.0 was published on 26 December 2026 (unsigned), so the
  first update can be tried with 0.1.1. macOS updates also need the app signed.
- The macOS and Windows builds: written and unit-tested on Linux, not yet built or run on those systems.
- GitHub and GitLab for real: Eloterm has no registered OAuth app yet.
- Anthropic, OpenAI and Gemini with real keys (no keys on the development machine; tested against local fakes of their
  APIs). MCP servers over HTTP.
- Sign-in through a real GitHub, Google, Microsoft or GitLab: no Eloterm OAuth apps are registered yet.
- The Eloterm server in production; a test server runs at `https://orbit.nkuvu.com` behind HTTPS with passkey sign-in
  ([running it](operations/server.md)). The end-to-end test ran against it with the real app and a headless Chrome (a
  virtual passkey authenticator): passkey and code sign-in, sharing, approval and typing from the web all passed on 25
  December 2026. Not yet tried: two real devices with a real passkey; the web client on a real phone (checked at phone
  size in Chromium only).

## Gaps

- An outside security review of sync encryption and the relay before the service opens (RFC 0010).
- VS Code extensions and Eloterm for VS Code (RFCs 0011, 0012) are next.
