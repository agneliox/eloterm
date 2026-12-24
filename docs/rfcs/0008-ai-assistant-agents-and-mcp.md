# RFC 0008: AI Assistant, Agents and MCP

- **Status**: Proposed (25 December 2026)
- **Module**: AI (models and providers, assistant, agents, MCP, skills)
- **Needs**: RFC 0002 (a real shell), RFC 0010 (what AI may see and do); RFC 0005 for hosted AI
- **Updated**: 25 December 2026

## 1. Summary

Orbit Terminal is AI-first: an assistant is built into every tab, can see the context the person allows (the folder,
recent commands and output, git state), and can suggest, explain and, with approval, run commands. It works with
several AI providers and local models, connects to MCP servers, runs agents and loads skills. The person always sees
what AI wants to run before it runs.

## 2. Specification

**Models and providers**

- One provider layer with several back ends: Anthropic (Claude), OpenAI, Google (Gemini), and local models through
  Ollama or any OpenAI-compatible server. New providers are added behind the same layer.
- Two ways to pay: **your own key** (kept in the system keychain, RFC 0010; works without an Orbit account) or
  **Orbit AI** through the account (RFC 0005), if offered.
- The model can be chosen per task (a fast one for completions, a stronger one for agents) and per tab.

**What the assistant does**

| Feature | Example |
| --- | --- |
| Command from words | "find files over 100 MB here" → `find . -size +100M`, placed on the line, not run |
| Explain | Select output or a command → what it means |
| Fix a failure | After a failed command: why it failed and a proposed fix (RFC 0006 keeps the error) |
| Ask about the session | "what did I change in the last hour?" using history and git |
| Inline suggestions | Next command or completion, shown greyed; Tab accepts |

**Agents**: a task in words ("upgrade the dependencies and make the tests pass") carried out in steps in a tab of its
own. Every command the agent wants to run is shown first; the person chooses an **approval mode**:

| Mode | What happens |
| --- | --- |
| Ask every time (default) | Each command waits for **Run** or **Skip**. |
| Allow safe commands | Read-only commands (`ls`, `cat`, `git status`) run; everything else asks. |
| Allow in this folder | Runs without asking, only inside the chosen folder; destructive commands still ask. |

Commands that delete, overwrite, push, use `sudo` or reach the network outside the allowed list always ask, in every
mode. Every agent action is logged and can be replayed.

**Existing AI command-line tools** (Claude Code, Codex, Gemini CLI and others) are first-class: they run in a normal tab,
and Orbit Terminal recognises them to give them room (a wider pane, notifications when they need input).

**MCP (Model Context Protocol)**

- **As a client**: the person adds MCP servers (local by stdio or remote by HTTP); their tools become available to the
  assistant and agents, each with its own approval.
- **From VS Code extensions**: MCP servers and language-model tools that extensions add are offered the same way
  ([RFC 0011](0011-vs-code-extensions.md)).
- **As a server**: Orbit Terminal can expose its tabs to outside agents (read a pane, open a tab, propose a command),
  off by default and approved per agent.

**Skills**: packaged instructions and scripts in the open Agent Skills format (a folder with a `SKILL.md`), loaded per
person or per project folder, so the assistant follows a team's way of working.

**Context the assistant may see**: chosen per tab: nothing, the command line only, recent commands, recent output, the
folder's git state. The default is the command line and recent commands; output only when the person asks about it.
What is sent is shown before sending ([RFC 0010](0010-security-and-privacy.md)).

## 3. Implementation

*Not yet:* everything.

## 4. Decisions

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| Several providers and local models behind one layer | No lock-in; works offline with a local model. |
| Bring your own key works without an account | Keeps the terminal useful without sign-in (RFC 0005). |
| Nothing runs without approval by default | The terminal has the person's full permissions; AI mistakes must be caught before they run. |
| MCP client first; MCP server later, off by default | Tools in, then controlled access out. |
| Skills in the open Agent Skills format | Shared with other AI tools rather than a format of our own. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Offer Orbit AI (hosted, paid through the account) | Only after "your own key" works; needs pricing and a server. |
| Default provider for new people | None selected: the first use asks, with a local model as an option. |
| Running agents in a sandbox (container) instead of the person's shell | Strongly worth doing for "Allow in this folder"; decide with RFC 0010. |
| Where AI conversations are kept | On the device, synced end-to-end encrypted when sync is on (RFC 0009). |
