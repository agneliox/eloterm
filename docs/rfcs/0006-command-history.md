# RFC 0006: Command History

- **Status**: Accepted; built (25 December 2026)
- **Module**: Command history (record, search, reuse)
- **Needs**: RFC 0002 (a real shell), RFC 0010 (secret filtering)
- **Updated**: 25 December 2026 (Zsh tested)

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
standard escape sequences (OSC 133, as used by other terminals), the command line with OSC 633;E and the folder with
OSC 7. Orbit Terminal loads it into each new shell after the person's own setup (`~/.bashrc`; for Zsh, the person's
own files through `ZDOTDIR`), once the person turns it on: the first window shows **Turn on shell integration?** with
**Turn on** and **Not now**, and Settings can change it later. Without it, no history is recorded and a pane says
"shell integration off" in the status bar.

**Using history**

- **Up / Down** in the command line: the shell's own behaviour, unchanged.
- **Search history** (`Ctrl+R` and a button): a searchable list filtered by text, folder, this tab or all, failed only,
  and date; Enter puts the command on the line without running it.
- Marks on the terminal next to each command: a green or red dot at the right edge of the command's line and in the
  scrollbar; hovering shows worked or failed and the duration; clicking offers **Copy**, **Put on the line** and, for a
  failure, **Ask why it failed** (RFC 0008).
- **Recent commands** in the processes panel (RFC 0003).
- Ctrl+R opens Orbit's search; Settings can give Ctrl+R back to the shell's own reverse search.

**Privacy rules** (detail in RFC 0010)

- A command that starts with a space is not recorded (the same rule as the shell's `ignorespace`, which the integration
  turns on).
- Secrets are not recorded: commands that match the secret filters (tokens, `password=`, `export *_KEY=`) are dropped or
  masked before saving.
- **Private tab** (Ctrl+Shift+P): records nothing in Orbit's history, and the shell's own history file is turned off
  (`HISTFILE=/dev/null`).
- Any entry can be deleted; **Clear history** deletes everything on this device (and, if synced, everywhere).
- Stored on the device in a local database (SQLite). Sync is off until the person turns it on, and is end-to-end
  encrypted ([RFC 0009](0009-sync-and-sessions-across-devices.md)).

## 3. Implementation

- *Built (25 December 2026):* shell integration for Bash and Zsh; the consent banner; recording in the host with folder, exit code, duration, tab, device, host
  and git branch; secret masking or dropping; optional tail of failed commands; private tabs; **Search history** with
  filters, delete and **Clear history**; command marks; Ctrl+R setting. Checked by `tests/unit.test.cjs` (marks parser,
  secret filters, store), `tests/host.test.cjs` (real Bash: recording, leading space, masking, private tab) and
  `tests/zsh.test.cjs` (real Zsh 5.9: the person's own files still load, recording, exit codes, leading space, folders
  with spaces, escaping; skipped where no Zsh is installed). The output kept for a command stops at its end mark, so
  the next prompt (and Zsh's end-of-line `%`) is not part of it.
  *Not yet:* Fish; importing existing shell history; a retention limit.

**Where the code lives**

- Shell integration scripts (`electron/shell-integration/orbit.bash`, `electron/shell-integration/zsh/`); how they are
  loaded (`electron/host/session.cjs`).
- Marks parser (`electron/lib/osc.cjs`); recording (`electron/host/host.cjs`, `recordCommand`); branch lookup
  (`electron/lib/git-head.cjs`).
- Store (`electron/lib/history.cjs`, SQLite at `~/.local/share/orbit-terminal/history.sqlite`).
- Search dialog (`src/components/HistorySearch.tsx`); marks (`src/components/TerminalPane.tsx`).

## 4. Decisions

| Decision | Detail |
|---|---|
| Own history beside the shell's (25 December 2026) | Richer fields and search without changing the person's shell setup. |
| Shell integration through OSC 133 (25 December 2026) | The standard way to know where commands start and end; OSC 633;E carries the command line and OSC 633;U marks a command that must not be recorded. |
| Ask before turning shell integration on (25 December 2026) | It changes what runs in the person's shell, so it starts off and the first window asks. |
| Output not kept by default (25 December 2026) | Size and secrets. |
| Ctrl+R opens Orbit's search, with a setting to give it back (25 December 2026) | Follows the specification; people who rely on the shell's reverse search can switch it off. |
| Zsh tested with an unpacked Debian package (25 December 2026) | The development machine has no Zsh installed; the test takes `ORBIT_TEST_ZSH` so an unpacked copy can be used, and runs by itself wherever Zsh is installed. |
| Recording happens in the host (25 December 2026) | The host sees every command, even with the window closed. |
| Sync off by default, end-to-end encrypted (25 December 2026) | History is among the most sensitive data on a machine (RFC 0009). |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Import existing shell history | Offer a one-time import of `~/.bash_history` and `~/.zsh_history` on first run. |
| How long history is kept | Forever by default, with a limit in settings. |
| History of commands run on SSH hosts | Recorded when shell integration runs on the remote host too. |
