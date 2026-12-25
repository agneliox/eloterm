# RFC 0003: Terminal Workspace

- **Status**: Accepted; built with real shells (25 December 2026)
- **Module**: Terminal workspace (tabs, panes, process panel, status bar, shortcuts)
- **Needs**: RFC 0002 (the Orbit host and its pseudo-terminals)
- **Updated**: 25 December 2026 (renaming tabs)

## 1. Summary

The terminal workspace is the main window: tabs across the top, one or two terminal panes per tab, a side panel on the
right and a status bar at the bottom. Every pane is a real shell running in the Orbit host, so tabs and their output
come back after the window closes and reopens.

## 2. Specification

**Window parts**, left to right and top to bottom:

| Part | What it does |
| --- | --- |
| Side rail | Brand mark; **Processes**, **Search history**, **Changes**, **Assistant** switch the side panel or open a dialog; **Account and sync** and **Settings** at the bottom. |
| Tabs | One tab per terminal. **New terminal** (+) opens a shell in the focused pane's folder. A dot shows a running command; a lock marks a private tab; a robot marks a tab running an AI tool (RFC 0008). Double-click the title (or File → **Rename Terminal…**) to rename it: Enter keeps the name, Esc cancels. × closes the tab and ends its shells. |
| Top actions | **Split terminal**, **Toggle theme**, **Toggle side panel**. |
| Panes | Each pane is its own shell, with a title, **Find** (Ctrl+Shift+F) and, for a second pane, ×. **Split terminal** opens a second shell in the same folder, side by side. |
| Side panel | **Processes** (below), **Changes** (RFC 0007), **Assistant** (RFC 0008) or **Account and sync** (RFC 0005, RFC 0009). |
| Status bar | Branch and changes (RFC 0007), shell, encoding, "shell integration off" or "private" when they apply, the AI tool running, and the focused pane's folder. |

**Processes panel**: every process under the focused pane's shell (name, running or idle, CPU, memory, the foreground
process marked), the session's CPU, memory and up time, refreshed every 2 seconds, and **Recent commands** in that pane
with copy and put-on-the-line buttons.

**Keyboard shortcuts** (also in the menus):

| Keys | Action |
| --- | --- |
| Ctrl+Shift+T / Ctrl+Shift+P | New terminal / new private terminal |
| Ctrl+Shift+D | Split terminal |
| Ctrl+Shift+W | Close terminal |
| Ctrl+Shift+O | Workspaces (save the open tabs, open a saved set) |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |
| Ctrl+Shift+C / Ctrl+Shift+V | Copy / paste |
| Ctrl+Shift+F | Find in the pane |
| Ctrl+R | Search history (can be given back to the shell, RFC 0006) |
| Ctrl+Shift+B / Ctrl+Shift+A / Ctrl+Shift+G | Side panel / assistant / changes |
| Ctrl+, | Settings |

All other keys go to the shell.

**Rules**

- At least one terminal is always open: closing the last one opens a new one.
- When a tab closes, the selection moves to its neighbour.
- Tabs, splits and the active tab are saved; reopening the window reattaches to the sessions still running in the host
  and replays their output. Sessions started outside the window (an agent, RFC 0008) get a tab of their own.
- **Saved workspaces** (File → **Workspaces…**): **Save open tabs** stores the tabs, their splits and each pane's folder
  under a name (the same name replaces the earlier one). **Open** adds them next to the open tabs, each terminal started
  in its saved folder; a folder that no longer exists falls back to the home folder. Private tabs are never saved
  (RFC 0010). Saved workspaces sync to the person's other devices when sync is on (RFC 0009).
- If the connection to the host drops, a banner says so and the window reconnects (restarting the host if needed).
- Output is announced to screen readers by xterm.js's own accessibility layer.

## 3. Implementation

- *Built (24 December 2026):* the prototype with mocked responses.
- *Built (25 December 2026):* everything above with real shells: tabs and splits with their own sessions, private tabs,
  the processes panel from `/proc`, the status bar, find, shortcuts and menus, saved layout and reattach after the window
  closes, command marks (RFC 0006). Checked with `npm run test:host` and the smoke check (screenshots of the real
  window). *Not yet:* SSH sessions in the tab model; dragging tabs.
- *Built (25 December 2026):* saved workspaces: the Workspaces dialog, saving and opening, and sync (RFC 0009). Checked
  with `tests/unit.test.cjs`, `tests/service.unit.test.cjs` and in the real window (Ctrl+Shift+O, **Open** started each
  terminal in its saved folder).
- *Built (25 December 2026):* renaming a tab by double-clicking its title; the host session takes the name too, so it
  shows in history, on other devices and to outside agents. Checked in the real window.

**Where the code lives**

- Window and workspace state (`src/App.tsx`): tabs, panes, side panel, shortcuts, saved layout.
- Saved workspaces: store `electron/features/workspaces.cjs` (`workspaces.json` in the data folder), dialog
  `src/components/WorkspacesDialog.tsx`, opening in `src/App.tsx` (`openWorkspace`).
- Terminal pane (`src/components/TerminalPane.tsx`): xterm.js, find, command marks, which keys go to the window.
- Processes panel (`src/components/ProcessPanel.tsx`), status bar (`src/components/StatusBar.tsx`).
- Session figures from `/proc` (`electron/lib/procstats.cjs`); sessions and scrollback (`electron/host/`).
- Styles (`src/App.css`).

## 4. Decisions

| Decision | Detail |
|---|---|
| Mocked responses only (24 December 2026) | Until RFC 0002's backend existed, the command line answered four commands from a fixed list. Replaced on 25 December 2026. |
| The first tab cannot be closed (24 December 2026) | Kept at least one session open. Replaced on 25 December 2026 by "closing the last tab opens a new one". |
| Closing the last tab opens a new one (25 December 2026) | Any tab can be closed, including the first; one terminal is always open. |
| The split pane is a second shell (25 December 2026) | Answers the open question: the secondary pane is a real shell in the same folder, not a fixed view. |
| Session restoration through the host (25 December 2026) | Answers the open question: sessions keep running in the host (RFC 0002) and the layout is saved in settings, so reopening reattaches. |
| One side panel switched from the rail (25 December 2026) | Answers the open question: Processes, Changes, Assistant and Account share the right panel. |
| Saved workspaces are named layouts, kept apart from the current layout (25 December 2026) | The current layout belongs to this machine and reattaches to running sessions; a saved workspace is a recipe (titles and folders) that starts new shells anywhere, so it can sync. Opening adds tabs rather than replacing the open ones, so nothing running is closed. |
| Renaming by double-click (25 December 2026) | Answers the open question: double-click the title, or File → Rename Terminal…; names do not follow the running command, so a name the person chose stays. |
| The status bar shows the folder instead of the cursor position (25 December 2026) | A line and column mean nothing in a shell; the folder does. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| SSH sessions in the tab model | How an SSH session appears among the tabs: not proposed yet. |
