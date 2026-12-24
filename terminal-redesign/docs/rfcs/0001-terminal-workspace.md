# RFC 0001: Terminal Workspace

Status: Accepted; built (24 December 2026)
Module: Desktop terminal redesign
Updated: 24 December 2026

## Summary

This RFC defines the first redesign prototype for Orbit Terminal. It establishes a dense workspace for terminal sessions, process visibility, split panes, and theme switching without pretending to provide real shell execution.

## Specification

- The application opens directly into a usable terminal workspace.
- Terminal tabs can be created and selected.
- A pane can be split into a secondary server view.
- The command input accepts local mock commands: `ls`, `pwd`, `git status`, and `clear`.
- The process panel reports session state and resource summaries.
- Theme controls must switch the full interface.
- Narrow layouts must remove secondary information instead of overlapping it.

## Implementation

The React UI lives in `src/App.tsx` and `src/App.css`. Electron lifecycle code lives in `electron-main.cjs` with a context-isolated preload in `electron-preload.cjs`.

Not yet implemented: node-pty or portable-pty integration, real process management, tab persistence, command history, and OS-native menus.

## Decisions

| Decision | Detail |
| --- | --- |
| 24 December 2026 | Use React and Vite for a fast visual prototype. |
| 24 December 2026 | Use Electron only as the desktop shell for this phase. |
| 24 December 2026 | Keep terminal responses mocked until a pseudo-terminal backend is added. |

## Open questions

- Which pseudo-terminal library should own process lifecycle: node-pty or portable-pty?
- Should session restoration be local file state or profile-based state?
- How should SSH sessions appear in the tab model?
