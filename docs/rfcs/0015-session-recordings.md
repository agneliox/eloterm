# RFC 0015: Session Recordings

- **Status**: Accepted; built (2 January 2027)
- **Module**: Session recordings (record a terminal, play it back by command, export a masked copy)
- **Needs**: RFC 0002 (the Eloterm host), RFC 0006 (command marks), RFC 0010 (secrets)
- **Updated**: 2 January 2027

## 1. Summary

A terminal can be recorded on request and played back later, moving through it command by command. Recordings stay on
the computer. A copy with the recognised secrets masked can be exported to share.

## 2. Specification

- **Recording.** Terminal → **Start or Stop Recording**, or the command palette (RFC 0003). Nothing is recorded unless
  the person starts it. While it runs, the tab shows a red square and the status bar says **Recording · stop**, which
  stops it. It goes on while the window is closed, and ends with the terminal.
- **What is kept.** What the terminal showed and when, its size, each command (with secrets masked) and its exit code.
  Never the keys pressed, so a password typed at a prompt that does not show it is not in the recording.
- **Private terminals are never recorded** (RFC 0010).
- **Limit.** A recording stops by itself at 50 MB, or when the disk is full, and a note says so.
- **Playing.** File → **Recordings…** lists them with date, length, number of commands and size. **Open** plays one:
  play and pause, a slider, the speed, and the list of commands. Choosing a command shows the screen as it was just
  before it ran. Waits longer than two seconds are shortened to two.
- **Sharing.** **Export…** writes a copy in asciicast version 2, which asciinema and other players read. Secrets the
  filters recognise are masked in it, also when they were printed letter by letter or appear again later; window titles
  and Eloterm's own marks are left out. The dialog says that the recording itself holds what the terminal showed,
  secrets included.
- **Private to the device.** Recordings never sync and are never sent to AI. Another device attached to the session
  (RFC 0009) cannot start or stop one.

## 3. Implementation

- *Built (2 January 2027):* everything above. Checked with `tests/terminal-tools.unit.test.cjs` (what is written, the
  limit, masking across pieces of output, shortened waits), `tests/host.test.cjs` (a real shell recorded through the
  host; no keys in the file; a private terminal refused; the file readable only by the person) and
  `tests/terminal-tools.test.cjs` (the real window: record, play, jump forwards and back).
- *Not yet:* a limit on the total size of all recordings; playing a file made by another program.

**Where the code lives**

- Recorder in the host: `electron/host/recorder.cjs`; host requests `record:start` and `record:stop`
  (`electron/host/host.cjs`).
- File format and masking: `electron/lib/cast.cjs`; list, delete and export: `electron/features/recordings.cjs`. Files:
  `recordings/` in the data folder, mode 0600.
- Dialog and player: `src/components/RecordingsDialog.tsx`; timeline: `src/recording.ts`.

## 4. Decisions

| Decision | Detail |
|---|---|
| The host records (2 January 2027) | It has every session's output, also with the window closed (RFC 0002). |
| asciicast version 2 (2 January 2027) | An open format that other players read. Exit codes sit in an event of our own, which the export leaves out. |
| Output only, never keys (2 January 2027) | Keys would hold passwords that the screen never showed. |
| The stored file is exact, the exported copy masked (2 January 2027) | The person needs the real screen to understand what happened, and the file never leaves the device. Filters miss things, so the dialog says "the secrets Eloterm recognises". |

## 5. Open questions

None at the moment.
