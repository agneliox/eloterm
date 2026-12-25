# Implementation status

What runs today, how it is checked and what is still missing. Per-area detail (what is built, *Not yet* items and
where the code lives) is in each RFC's *Implementation* section ([index](rfcs/README.md)); the plan is in
[roadmap.md](roadmap.md).

Updated: 25 December 2026

## How it is checked

Before each commit: `npm run build` (TypeScript and the Vite build), `npm run lint` (oxlint) and `npm test`:
`tests/unit.test.cjs` (marks parser, secret filters, history store), `tests/git.unit.test.cjs` (git and code hosts), `tests/ai.unit.test.cjs` (AI providers against local fakes, approval
rules, agent loop, context, skills) and `tests/host.test.cjs` (real Bash sessions on a
pseudo-terminal in the Orbit host). The smoke check (`npm run smoke`) opens the real Electron window and saves a
screenshot. All passed on 25 December 2026. See [development/guide.md](development/guide.md#4-checks).

## Built and tested

| Area | State | RFC |
| --- | --- | --- |
| Real terminal: node-pty shells in the Orbit host, xterm.js in the window, sessions that survive closing the window | Built; host tests and smoke check pass | [0002](rfcs/0002-architecture-and-technology.md) |
| Workspace: tabs and split panes with their own shells, private tabs, processes panel from `/proc`, status bar, find, shortcuts, menus, saved layout | Built; checked in the real window | [0003](rfcs/0003-terminal-workspace.md) |
| Themes (follow the system, dark, light), terminal colours, narrow layouts | Built | [0004](rfcs/0004-design-themes-and-layout.md) |
| Command history: Bash shell integration with consent, recording, search, delete, clear, marks, secret masking, private tabs | Built; host tests pass | [0006](rfcs/0006-command-history.md) |
| Keychain, secret filters, Privacy page, no statistics collected | Built | [0010](rfcs/0010-security-and-privacy.md) |
| AI: Anthropic, OpenAI-compatible, Ollama and Gemini providers; assistant panel (ask, command from words, fix, explain, next-command chips, preview before sending); commit messages; agents in their own tab with approval modes and a log; MCP client; skills; saved conversations | Built; tested against fake providers and a real local model (Ollama, qwen3.5) | [0008](rfcs/0008-ai-assistant-agents-and-mcp.md) |
| Version control: status bar, Changes panel, diffs, visible git actions; GitHub and GitLab pull requests and checks with device sign-in | Built; local git tested on real repositories, code hosts against a local fake | [0007](rfcs/0007-version-control.md) |

## Not yet tested

- Zsh shell integration (written; no Zsh on the development machine).
- The packaged build (`npm run electron:build`) on a machine other than the development one.
- The narrow layouts, by automated tests.
- GitHub and GitLab for real: Orbit has no registered OAuth app yet.
- Anthropic, OpenAI and Gemini with real keys (no keys on the development machine; tested against local fakes of their
  APIs). MCP servers over HTTP.

## Gaps

- Accounts, sync and live sessions (RFCs 0005, 0009) are next.
- AI: hosted Orbit AI, a model per task, Orbit as an MCP server, agents in a sandbox (RFC 0008).
- Fish shell integration; importing existing shell history; SSH sessions in the tab model.
