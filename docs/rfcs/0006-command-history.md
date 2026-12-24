# RFC 0006: Command History

- **Status**: Proposed (25 December 2026)
- **Module**: Command history (record, search, reuse)
- **Needs**: RFC 0002 (a real shell), RFC 0010 (secret filtering)
- **Updated**: 25 December 2026

## 1. Summary

Orbit Terminal keeps its own history of every command run in it: what was typed, where, when, how long it took and
whether it worked. People can search it, rerun from it and, if they choose, sync it to their other devices. It sits
next to the shell's own history (`~/.bash_history`, `~/.zsh_history`), which keeps working as before.

## 2. Specification

**What a history entry holds**

| Field | Example |
| --- | --- |
| Command | `git push origin main` |
| Folder | `~/work/orbit` |
| Started, duration | 25 Dec 2026 10:14, 2.3 s |
| Exit code | `0` (worked) or the error code |
| Session and tab | the tab it ran in |
| Device and host | this laptop; or the remote host for SSH |
| Git branch | `main`, when in a repository (RFC 0007) |

Output is **not** kept by default (it is large and often holds secrets); an option keeps the last lines of failed
commands, so AI can explain the error ([RFC 0008](0008-ai-assistant-agents-and-mcp.md)).

**How the terminal knows what a command is.** An emulator only sees characters, not commands. Shell integration solves
this: a small script, loaded into Bash, Zsh or Fish, marks the prompt, the command, its output and its exit code with
standard escape sequences (OSC 133, as used by other terminals). Orbit Terminal installs and loads it per session with
the person's consent; without it, history falls back to what was typed on the command line.

**Using history**

- **Up / Down** in the command line: the shell's own behaviour, unchanged.
- **Search history** (`Ctrl+R` and a button): a searchable list filtered by text, folder, this tab or all, failed only,
  and date; Enter puts the command on the line without running it.
- Marks on the terminal next to each command: worked or failed, duration; click to copy or rerun.

**Privacy rules** (detail in RFC 0010)

- A command that starts with a space is not recorded (the same rule as the shell's `ignorespace`).
- Secrets are not recorded: commands that match the secret filters (tokens, `password=`, `export *_KEY=`) are dropped or
  masked before saving.
- **Private tab**: records nothing.
- Any entry can be deleted; **Clear history** deletes everything on this device (and, if synced, everywhere).
- Stored on the device in a local database (SQLite). Sync is off until the person turns it on, and is end-to-end
  encrypted ([RFC 0009](0009-sync-and-sessions-across-devices.md)).

## 3. Implementation

*Not yet:* everything. [RFC 0003](0003-terminal-workspace.md) lists command history as not built; this RFC replaces
that line.

## 4. Decisions

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| Own history beside the shell's | Richer fields and search without changing the person's shell setup. |
| Shell integration through OSC 133 | The standard way to know where commands start and end. |
| Output not kept by default | Size and secrets. |
| Sync off by default, end-to-end encrypted | History is among the most sensitive data on a machine. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Import existing shell history | Offer a one-time import of `~/.bash_history` and `~/.zsh_history` on first run. |
| How long history is kept | Forever by default, with a limit in settings. |
| History of commands run on SSH hosts | Recorded when shell integration runs on the remote host too. |
