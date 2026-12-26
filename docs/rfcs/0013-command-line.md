# RFC 0013: Eloterm Command Line

- **Status**: Proposed (26 December 2026)
- **Module**: Command line (`eloterm` commands in any terminal)
- **Needs**: RFC 0002 (the Eloterm host), RFC 0005 (device sign-in), RFC 0006 (history), RFC 0009 (live sessions),
  RFC 0010 (approval, keys, secrets)
- **Updated**: 26 December 2026

## 1. Summary

People who keep their own terminal (GNOME Terminal, iTerm2, Windows Terminal, an SSH session to a server) should still
be able to use Eloterm's sessions: open their terminal from a phone or a browser, keep a session running after they
disconnect, and record command history. The command line brings the Eloterm host to any terminal: `eloterm share`
starts a shell inside a host session, right where the person is typing, and shares it the same way the desktop app
does. The window becomes optional; the host, the relay, the encryption and the approval rules stay the same.

## 2. Specification

**What it is.** A program named `eloterm` that talks to the Eloterm host over the host's socket, as the window does
(RFC 0002). It renders a host session in the terminal it runs in: the person's input goes to the session and the
session's output comes back, like `tmux attach`. When no host is running it starts one. The same host serves the
window, the command line and remote devices, so a session started from the command line appears as a tab in the
desktop app, and the other way round, on a machine that has both.

**Commands** (first version):

| Command | What it does |
| --- | --- |
| `eloterm share` | Starts the person's shell in a new host session, shows how to open it from another device (the web address and a QR code drawn with text characters), waits for the first device and asks for approval, then attaches the current terminal to the session. Turns live sessions on for this machine (RFC 0009) if they are off, after saying so. |
| `eloterm attach [session]` | Attaches to a session that kept running, by name or id; with no argument, to the most recent one. |
| `eloterm ls` | Lists the host's sessions: name, shell, folder, started, attached here or elsewhere, shared or not. |
| `eloterm new [--name N] [--cwd DIR]` | Starts a session without sharing it and attaches to it (sessions that survive a closed terminal or a dropped SSH connection). |
| `eloterm login` / `eloterm logout` | Signs this device in with the device code (RFC 0005): shows a short code and the address to type it at on another device. `logout` revokes this device's token. |
| `eloterm devices` | Lists devices waiting for approval and approved devices, with their fingerprints; `eloterm approve <id>`, `eloterm deny <id>`, `eloterm revoke <id>` act on them. |
| `eloterm pair` | Shows the pairing QR code (RFC 0009) as text, for adding a phone that is not signed in. |
| `eloterm status` | Signed in or not, the server, live sessions on or off, connected devices, the host's version. |
| `eloterm host stop` | Ends the host and every session in it, after asking (as **End all sessions now** does). |

**Rules it must keep.**

- **The host stays the only place shells run** (RFC 0002). The command line is a client of the host socket, never a
  second terminal backend; the socket stays readable only by the person (RFC 0010).
- **Nothing is shared without an explicit step.** `eloterm share` is that step; `new` and `attach` never share. Live
  sessions follow RFC 0009 part B unchanged: end-to-end encrypted, approval on this machine after comparing
  fingerprints, one typist at a time, and no starting, ending or running commands from another device.
- **Approval happens on this machine, in text.** A device waiting for approval is shown with its name and fingerprint;
  only `y` approves, anything else denies. While a session fills the terminal, a waiting device is announced without
  corrupting the screen: the terminal's title and a bell, and the command `eloterm devices` (or the escape below) to
  answer. A request nobody answers expires as it does in the window.
- **Detaching is an escape the shell never sees.** As in SSH: Enter, then `~.` detaches (the session keeps running);
  Enter, then `~?` lists the escapes (`~d` devices waiting for approval, `~~` sends a literal `~`). Closing the
  terminal or dropping the SSH connection also detaches; it never ends the session.
- **History and shell integration work as in the window** (RFC 0006): the same consent, asked once in text, the same
  scripts, the same secret masking, the same history database.
- **Secrets stay in the system keychain** (RFC 0010): the device token after `eloterm login` is saved where the window
  saves it. Where there is no keychain (a server without a Secret Service), see the open questions.
- **The terminal's size follows the person's terminal**: a resize is passed to the session; when two terminals attach
  to one session, the session takes the size of the one that typed last.
- **It says what it does.** Every command that connects out (sign-in, sharing, pairing) names the server it talks to.

**Who it is for.** Someone who will not switch terminal apps; someone on a server over SSH who wants to reach that
shell from a phone, or keep it running across a dropped connection; someone who wants Eloterm's history in their
usual terminal.

## 3. Implementation

*Not yet built.* The pieces exist and are reused, not rewritten:

- the host and its socket protocol (`electron/host/host.cjs`, `electron/lib/host-client.cjs`), including starting a
  host when none is running;
- device sign-in (`electron/features/account.cjs`, server endpoints `/auth/device` and `/auth/device/token`);
- live sessions, approval and pairing in the host (`electron/host/remote.cjs`: `remote:configure`, `remote:approve`,
  `remote:deny`, `remote:revoke`, `remote:pair-start`), today driven from the window through
  `electron/features/sync.cjs`;
- the keychain (`electron/lib/keychain.cjs`), which already uses command-line tools and so works without Electron.

To build: the `eloterm` program (argument parsing, raw terminal mode, resize, the escape reader, a text QR code);
moving the parts of `account.cjs` and `sync.cjs` that the command line needs out of the Electron feature modules into
plain modules both can use; and packaging (see the decisions and open questions).

**Where the code would live**: `cli/` (the program), sharing `electron/lib/` and `electron/host/`; tests in
`tests/cli.test.cjs` with a real host and a pseudo-terminal standing in for the person's terminal.

## 4. Decisions

*Proposed (26 December 2026):*

| Decision | Detail |
| --- | --- |
| A client of the existing host, not a new backend | One place where shells run keeps sessions, history and sharing the same whatever the person uses to look at them, and lets the window and the command line attach to the same session. |
| SSH-style escapes for detaching | Enter then `~.` is known from SSH and never collides with what shells and editors use, unlike a control-key prefix such as tmux's Ctrl+B. |
| Two ways to get it | With the desktop app: the installed `eloterm` program runs the command line when given a command (`eloterm share`), and opens the window when given none. Without the app: a package for Node.js (`npm install -g eloterm`; the name is free) that carries the host and the terminal library built for Node.js instead of Electron. Linux and macOS first; Windows after, with the host's named pipe. |
| Approval stays in this terminal or this machine's window | A remote device can never approve itself or another device; the command line asks in text, the window keeps its own prompt, and either answers for the host. |

## 5. Open questions

| Topic | Proposal on the table |
| --- | --- |
| Secrets where there is no keychain | Servers often have no Secret Service, so `secret-tool` cannot save the device token. Options: refuse and explain (strict RFC 0010); keep the token only in the host's memory until it stops (sign in again after a reboot); or, only when the person passes `--store-token-in-file`, a file readable only by them, said plainly. Proposal: memory only by default, the file only on request. |
| One program or two | Whether the desktop app's `eloterm` program can run commands without starting Electron's window machinery (it must start fast and work over SSH with no display), or whether the app installs a small separate launcher. To try on each system before choosing. |
| A host without the app on servers | Whether the Node.js package should also install a user service (systemd user unit, launchd agent) so the host starts at login, or whether starting on first use is enough. |
| Showing other devices while attached | Whether to draw a one-line status bar (devices watching, who is typing) at the bottom of the terminal, as tmux does, or keep the screen untouched and use only the title and `~d`. Proposal: untouched by default. |
| Remote commands without attaching | Whether `eloterm run <session> -- command` should exist for scripts. It would be the first way to type into a session without seeing it, so it needs its own look at RFC 0010 first. |
