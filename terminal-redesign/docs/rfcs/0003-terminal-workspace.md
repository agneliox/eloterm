# RFC 0003: Terminal Workspace

- **Status**: Accepted; built as a prototype (24 December 2026)
- **Module**: Terminal workspace (tabs, panes, command input, process panel, status bar)
- **Needs**: RFC 0002 (a pseudo-terminal backend, for anything beyond mocked output)
- **Updated**: 25 December 2026

## 1. Summary

The terminal workspace is the main window: tabs across the top, one or two terminal panes, a command line, a process
panel on the right and a status bar at the bottom. In the prototype every response is mocked; the workspace never
pretends to run a real shell.

## 2. Specification

**Window parts**, left to right and top to bottom:

| Part | What it does |
| --- | --- |
| Side rail | Brand mark, Terminals (active) and Search terminals buttons. |
| Tabs | One tab per terminal session. **New terminal** (+) adds `shell N` and selects it. Every tab except the first can be closed. |
| Top actions | **Split terminal**, **Toggle theme**, **Toggle process panel**. |
| Primary pane | Title (`zsh`), **Clear terminal**, the output, and the command line with its prompt. |
| Secondary pane | Opens with **Split terminal**; shows a second view (`server`) and closes with its own ×. |
| Process panel | Session processes with a running or idle dot, an active count, and CPU, Memory and Up time figures. |
| Status bar | Branch, shell, encoding, cursor position. |

**Rules**

- The command line accepts local mock commands only: `ls`, `pwd`, `git status` and `clear`. Anything else answers
  `command not found: <command>`, shown as an error line.
- `clear` and **Clear terminal** empty the output.
- Output lines have a kind (muted, prompt, output, success, error), each with its own colour ([RFC 0004](0004-design-themes-and-layout.md)).
- The output area is announced to screen readers as it changes (`aria-live="polite"`).
- The process panel reports session state and resource summaries.

## 3. Implementation

- *Built (24 December 2026):* everything in the table above. Tabs, split, theme and panel toggles, clear and the four
  mock commands work. *Not yet:* each tab having its own output (all tabs share one output today); real processes and
  figures in the panel and the status bar (all fixed text); search; command history (arrow keys; now [RFC 0006](0006-command-history.md)); the real git branch in the status bar
  ([RFC 0007](0007-version-control.md)); keyboard shortcuts;
  tab persistence; closing a tab does not move the selection to another tab.

**Where the code lives**

- Workspace component (`src/App.tsx`): state for tabs, active tab, output lines, command, theme, panel and split; the
  mock responses in `runCommand`.
- Styles (`src/App.css`): rail, top bar, tabs, panes, process panel, status bar.

## 4. Decisions

| Decision | Detail |
|---|---|
| Mocked responses only (24 December 2026) | Until RFC 0002's backend exists, the command line answers four commands from a fixed list. |
| The first tab cannot be closed (24 December 2026) | Keeps at least one session open. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Session restoration | Local file state or profile-based state. |
| SSH sessions in the tab model | How an SSH session appears among the tabs: not proposed yet. |
| Where the AI assistant and the Changes panel sit | Beside **Processes** in the right panel, or a panel each (RFCs 0007, 0008). |
| What the secondary pane holds | Today a fixed "server" view; with a real backend it could be a second shell. |
