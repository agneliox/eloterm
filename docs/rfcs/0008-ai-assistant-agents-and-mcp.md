# RFC 0008: AI Assistant, Agents and MCP

- **Status**: Accepted; built (25 December 2026)
- **Module**: AI (models and providers, assistant, agents, MCP, skills)
- **Needs**: RFC 0002 (a real shell), RFC 0010 (what AI may see and do); RFC 0005 for hosted AI
- **Updated**: 2 January 2027 (agents followed from another device; a copy of the repository per agent)

## 1. Summary

Eloterm is AI-first: an assistant is built into every tab, can see the context the person allows (the folder,
recent commands and output, git state), and can suggest, explain and, with approval, run commands. It works with
several AI providers and local models, connects to MCP servers, runs agents and loads skills. The person always sees
what AI wants to run before it runs.

## 2. Specification

**Models and providers**

- One provider layer with several back ends: Anthropic (Claude), OpenAI, Google (Gemini), and local models through
  Ollama or any OpenAI-compatible server. New providers are added behind the same layer.
- Two ways to pay: **your own key** (kept in the system keychain, RFC 0010; works without an Eloterm account) or
  **Eloterm AI** through the account (RFC 0005), if offered.
- The model can be chosen per task (a fast one for completions, a stronger one for agents) and per tab.
- **Local models first**: while no provider is chosen, the assistant looks for Ollama at its address (localhost unless
  changed) and, if it runs, offers its models in one step (**Use local models**), so nothing leaves the computer. If
  Ollama runs without models it shows the `ollama pull` command; if it is not there, **Get Ollama**. Ollama is never
  bundled or required: Eloterm works without AI, and the person's own install is used when there is one.

**What the assistant does**

| Feature | Example |
| --- | --- |
| Command from words | "find files over 100 MB here" → `find . -size +100M`, placed on the line, not run |
| Explain | Select output or a command → what it means |
| Fix a failure | After a failed command: why it failed and a proposed fix (RFC 0006 keeps the error) |
| Ask about the session | "what did I change in the last hour?" using history and git |
| Next-command chips | Up to three likely next commands, shown as chips; clicking one puts it on the line |

**Agents**: a task in words ("upgrade the dependencies and make the tests pass") carried out in steps in a tab of its
own. Every command the agent wants to run is shown first; the person chooses an **approval mode**:

| Mode | What happens |
| --- | --- |
| Ask every time (default) | Each command waits for **Run** or **Skip**. |
| Allow safe commands | Read-only commands (`ls`, `cat`, `git status`) run; everything else asks. |
| Allow in this folder | Runs without asking, only inside the chosen folder; destructive commands still ask. |

Commands that delete, overwrite, push, use `sudo` or reach the network outside the allowed list always ask, in every
mode. Every agent action is logged and can be replayed.

**A copy of the repository per agent**: with **Work in its own copy of the repository** on (off at first), an agent gets
a git worktree of its own, so several work on one repository at once without touching each other or the person's files.

- The copy starts from the last commit, on a new branch `eloterm/<task>-<id>`. Changes not committed and files git
  ignores are not in it, and the panel says so. It lives beside Eloterm's data folder, never inside it or the repository.
- **Copies of this repository** lists each agent's changes with their differences, committed or not, to compare them.
- **Bring into my folder** commits what is left on the copy's own branch, then runs `git merge --squash` **visibly in the
  person's terminal** (RFC 0007): the changes arrive staged, and the person commits them. **Delete copy** asks first, then
  removes the folder and its branch. Neither works while the agent is running.
- Without a copy, a second agent cannot start while one works, as both would edit the same files.
- "Allow in this folder" follows an agent into its copy when the repository is inside the allowed folder.

**Existing AI command-line tools** (Claude Code, Codex, Gemini CLI and others) are first-class: they run in a normal tab,
and Eloterm recognises them to give them room (a wider pane, notifications when they need input).

**MCP (Model Context Protocol)**

- **As a client**: the person adds MCP servers (local by stdio or remote by HTTP); their tools become available to the
  assistant and agents, each with its own approval.
- **From VS Code extensions**: MCP servers and language-model tools that extensions add are offered the same way
  ([RFC 0011](0011-vs-code-extensions.md)).
- **As a server**: Eloterm can expose its tabs to outside agents (read a pane, open a tab, propose a command),
  off by default and approved per agent. An agent can list terminals, read the last lines one shows (secrets masked),
  open a terminal and put a one-line command on a terminal's line; it never runs or types, never sees private tabs and
  never receives the event stream. A proposed command is refused while a command runs in that terminal, or if it holds
  control characters (nothing it sends can press Enter). The approval is the person's consent for an agent that talks
  through Eloterm's MCP server; it is not a wall against programs already running as the same user.

**Skills**: packaged instructions and scripts in the open Agent Skills format (a folder with a `SKILL.md`), loaded per
person or per project folder, so the assistant follows a team's way of working.

**Context the assistant may see**: chosen per tab: nothing, the command line only, recent commands, recent output, the
folder's git state. The default is the command line and recent commands; output only when the person asks about it.
What is sent is shown before sending ([RFC 0010](0010-security-and-privacy.md)). A private tab shares at most its
folder. Commands the assistant suggests are only ever placed on the line, never run from the assistant.

**Agents from another device** (RFC 0009). Off until the person turns on **Let the devices allowed below follow AI
agents and answer them** in the Account panel of the computer; no other device can turn it on.

- An approved device then sees the agents run since Eloterm was opened: the task, each step, the question one waits on,
  and the files not committed in its folder with their differences. It can **Allow once**, **Skip** or stop an agent.
- It cannot start an agent, nor choose **Always**: widening what runs without asking stays at the computer.
- A question is answered once, wherever the answer comes from; the computer's panel moves on by itself, and the steps and
  the log name the device that answered.
- Agents run in the window, so they can be followed only while it is open.

## 3. Implementation

*Built (25 December 2026):*

- **Provider layer**: Anthropic through the official SDK (`@anthropic-ai/sdk`, streaming, tool use, server-side
  refusal fallbacks on the models that accept them); OpenAI and any OpenAI-compatible server, Ollama included, through
  the chat completions API; Google Gemini. Keys from the keychain; **Test** in Settings lists the provider's models.
  Default Claude model `claude-opus-5-5`; the model is set per provider.
- *Built (26 December 2026):* local models on first use: `detectOllama` in `electron/ai/providers.cjs` asks Ollama's
  model list (1.5 seconds at most) through `ai:detect-local`; the offer is `src/components/LocalModels.tsx`, and the
  first choice comes from `pickModel` in `src/models.ts` (the smallest model of about 7B or more, quick and usually able
  to call tools; otherwise the largest, or the first). Checked by `tests/ai.unit.test.cjs` (found with its models, nothing
  listening, an error, a server that never answers; the first choice) and in the real window with a real Ollama
  (`qwen3.5` 2B, 9B and 27B: 9B is offered).
- **Assistant panel** (the robot in the rail): Ask (a saved conversation), Command (words to a command), Why did it
  fail? (the last failed command and its output), Suggest next (chips), Explain (from the mark menu and selections).
  Replies stream; commands in replies become chips that put the command on the line. Per tab: what it shares and
  **No AI in this tab**. **Show what will be sent** previews the exact text, with the number of secrets masked.
- **Commit messages** from the staged diff (the Changes panel's *Draft with AI*, RFC 0007).
- **Agents**: Agent mode starts one in a new tab (its own host session); built-in tools `run_command`, `read_file` and
  `load_skill`, plus MCP tools. Approval modes Ask every time / Allow safe commands / Allow in this folder, with the
  always-ask rules (delete, move or overwrite, redirect to a file, `sudo`, `git push`, `git reset --hard`, network
  outside the allowed list, nested commands). **Run**, **Skip** or **Always** (remembers the program for this agent;
  for an MCP tool, adds it to the allowed tools). Reading a file outside the folder or one that may hold secrets asks.
  At most 40 steps; **Stop** ends it. Every step and decision is logged to `agent-log.jsonl` in the data folder.
- **MCP client**: servers added in Settings, MCP servers (stdio command or HTTP URL), with environment values from the
  keychain; each tool asks before use unless allowed.
- **Skills**: `SKILL.md` folders in `~/.config/eloterm/skills` and in `.eloterm/skills` of the folder or any parent;
  the model sees names and descriptions and loads one with `load_skill`.
- **Conversations** kept on the device (`ai-conversations.json`, last 50), as sent (masked).
- AI command-line tools in a tab are recognised (status bar, notification when they ring the bell).
- **A model per task**: Settings → AI → **A model per task**: `provider:model` for command from words, suggestions,
  explain, fix, questions, commit messages or agents; empty uses the chosen provider.
- **Agents in a sandbox**: Settings → AI → **Run agents in a sandbox**: the agent's shell runs under bubblewrap
  (`bwrap`): the system read-only, only the agent's folder and a private `/tmp` writable, no network, `~/.ssh`, cloud
  credentials, Eloterm's data and runtime sockets (the host's, ssh-agent, D-Bus) hidden. Approvals still apply.
- **Past agents**: the Agent tab lists past agents from the log; one opens with every step and approval decision,
  **Replay** shows them again one by one, **Run again** starts a new agent with the same task and folder.
- **Eloterm AI**: a provider that uses the Eloterm account instead of a key. The Eloterm server passes Anthropic Messages API
  requests on with the operator's key, for signed-in devices only, within the models and the daily request limit it
  offers; it keeps a daily count, never the questions or answers ([running it](../operations/server.md)).
- **MCP server**: Settings → MCP servers → **Outside agents**: the switch, the entry to paste into an agent's MCP
  servers (Electron as Node running `electron/mcp-server.cjs`, stdio), and allowed agents with **Remove**. An agent's
  first call shows a banner in the window, *<name> wants to use your terminals*, with **Allow** or **Deny**; unanswered
  after two minutes it is refused. Tools: `list_terminals`, `read_terminal`, `open_terminal`, `propose_command`.
  Terminals an agent opens appear as tabs named after it.

- *Built (2 January 2027):* agents from another device. The host refuses every request while the switch is off, and
  otherwise passes it to the app and the answer back. A difference is shown only for a file git lists as changed in the
  agent's folder, so a device cannot name another file. Checked by `tests/agent-control.unit.test.cjs`,
  `tests/remote.test.cjs` (off by default, no device can turn it on or speak for the window) and `tests/web.e2e.cjs`
  flow E (a fake model: one step allowed and one skipped from a browser at phone size).

- *Built (2 January 2027):* a copy of the repository per agent, and several agents at once in the Assistant panel.
  Changes are read through a temporary index, so nothing the agent staged is touched. Checked by
  `tests/worktrees.unit.test.cjs` (real repositories) and `tests/worktrees.test.cjs` (two agents in the real window,
  compared, one brought over, one deleted). *Not yet:* in a sandbox an agent cannot commit in its copy, because the
  repository's own `.git` stays read-only; its changes still come over. Submodules are not filled in.

*Not yet:* MCP and language-model tools from VS Code extensions (RFC 0011); prices for Eloterm AI (a daily request
limit stands in). Conversations sync through RFC 0009.

**Where the code lives**

- Providers `electron/ai/providers.cjs`; prompts and data wrapping `electron/ai/prompts.cjs`; approval rules
  `electron/ai/policy.cjs`; agents `electron/ai/agent.cjs`; MCP `electron/ai/mcp.cjs`; skills `electron/ai/skills.cjs`.
- IPC handlers and context building `electron/features/ai.cjs`; recent output for context: the host's `tail` request
  (`electron/host/host.cjs`).
- Window: `src/components/AssistantPanel.tsx`; provider, MCP and approval settings in `src/components/SettingsDialog.tsx`.
- Agents from another device: `electron/features/agent-control.cjs` (the app), `electron/host/agent-relay.cjs` (the host),
  `src/web/Agents.tsx` and `src/web/useAgents.ts` (the web client).
- Copies: `electron/features/worktrees.cjs`, `src/components/AgentCopies.tsx`.
- MCP server: `electron/mcp-server.cjs` (stdio, the MCP SDK) and the host's rules in `electron/host/agents.cjs`; the
  approval banner in `src/App.tsx`.
- Tests: `tests/ai.unit.test.cjs` (fake Anthropic and OpenAI servers, approval rules, agent loop, context, skills;
  `ELOTERM_TEST_OLLAMA=<model>` adds a real local model); `tests/agents.test.cjs` (a real MCP client against the MCP
  server and a real host: off by default, allow and deny, masking, private tabs, propose without running);
  `tests/sandbox.test.cjs` (a real Bash under bubblewrap: folder only, no network, keys and the host hidden); Eloterm AI,
  model per task and the log reader in `tests/ai.unit.test.cjs`.
- Sandbox: `sandboxLaunch` in `electron/host/session.cjs`. Past agents: `readAgentLog` in `electron/ai/agent.cjs`,
  `src/components/AgentHistory.tsx`. Eloterm AI: `server/ai.cjs` and the `orbit` provider in `electron/ai/providers.cjs`.

## 4. Decisions

| Decision | Detail |
|---|---|
| Several providers and local models behind one layer (25 December 2026) | No lock-in; works offline with a local model. |
| Bring your own key works without an account (25 December 2026) | Keeps the terminal useful without sign-in (RFC 0005). |
| Nothing runs without approval by default (25 December 2026) | The terminal has the person's full permissions; AI mistakes must be caught before they run. |
| MCP client first; MCP server later, off by default (25 December 2026) | Tools in, then controlled access out. |
| MCP server limits enforced by the host (25 December 2026) | The host marks the connection as an agent and answers only four requests; the MCP server script cannot widen that. Approval is by the name the MCP client gives, as consent, since any same-user program can reach the socket anyway. |
| Agents propose, the person runs (25 December 2026) | `propose_command` types the line without Enter and refuses control characters; an outside agent has no approval flow of ours, so it gets no way to run anything. |
| Agents in a sandbox with bubblewrap (25 December 2026) | Answers the open question: bubblewrap is small, needs no root, and is on most Linux systems; the folder plus hidden key folders and sockets is what keeps a confused agent from doing harm. Off by default, since some tasks need the network. |
| Eloterm AI as an Anthropic pass-through (25 December 2026) | The app reuses its Anthropic client; the server swaps the device token for the operator's key and enforces models and a daily limit. Not end-to-end encrypted, because the model must read the question; stated in Settings and RFC 0010. |
| A model per task as provider:model (25 December 2026) | One field per task, empty by default, so the simple setup stays one provider and one model. |
| Skills in the open Agent Skills format (25 December 2026) | Shared with other AI tools rather than a format of our own. |
| Chips instead of greyed inline suggestions (25 December 2026) | Tab already belongs to the shell's completion, and greyed text drawn over the line confuses the shell's own display; chips are clear and put the command on the line only when clicked. |
| Anthropic through its official SDK; the others over HTTP (25 December 2026) | The SDK handles streaming, retries and tool input; OpenAI-compatible servers and Gemini need only a small client. |
| Default Claude model `claude-opus-5-5`, with server-side refusal fallbacks (25 December 2026) | The current Opus; a declined request is retried by the API on a fallback model instead of failing. |
| Assistant commands go on the line, never run (25 December 2026) | Running is the agent's job, under the approval rules; the assistant only suggests. |
| A private tab shares at most its folder (25 December 2026) | Matches the promise that private tabs keep nothing (RFC 0010); selected text and explicit failures are still the person's choice. |
| An agent runs in its own tab and host session (25 December 2026) | The person watches every command run and can type there; the agent never uses their working terminal. |
| "Always" is scoped to one agent for commands, kept for MCP tools (25 December 2026) | A new agent starts cautious again; MCP tools are allowed one by one in Settings. |
| Offer local models before any other provider, never bundle Ollama (26 December 2026) | A local model keeps everything on the computer, which suits a terminal best, and many people already run Ollama. Bundling it would add gigabytes and a second service for people who do not want AI; detecting the person's own install costs one local request, made only while no provider is chosen. |
| Tools and MCP servers from VS Code extensions join the assistant (26 December 2026) | An extension's language-model tools and MCP servers ([RFC 0011](0011-vs-code-extensions.md)) are offered with the person's own; each use asks first like any MCP tool, so installing an extension never lets it act without a step. |
| Another device may allow one step, never Always, and never start an agent (2 January 2027) | A device allowed to attach can already type in a terminal, so allowing a shown step adds little risk; a standing permission given from a small screen adds a lot. Following agents has its own switch, off at first, because it shows more than the terminals do. |
| A git worktree per agent, offered and not forced (2 January 2027) | Two agents in one folder overwrite each other. A worktree shares the repository's history, so it is quick and small, but lacks uncommitted changes and installed packages, which some tasks need. |
| An agent's work arrives as staged changes, by a visible squash merge (2 January 2027) | The person reviews one set of changes and writes the commit; the agent's own steps do not enter their history. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Prices for Eloterm AI | Built with a daily request limit set by the operator; what people pay, if anything, is a business decision (RFC 0001). |
| Default provider for new people | None selected today: the panel asks the person to choose, local models included. |
| Where AI conversations are kept | On the device, synced end-to-end encrypted when sync is on (RFC 0009). |
