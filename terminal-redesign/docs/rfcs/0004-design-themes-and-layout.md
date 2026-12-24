# RFC 0004: Design, Themes and Layout

- **Status**: Accepted; built (24 December 2026)
- **Module**: Cross-cutting: colours, type, themes, narrow windows, accessibility
- **Updated**: 25 December 2026

## 1. Summary

One visual system covers the whole interface: a light and a dark theme built from the same colour names, a monospace
type stack for terminal text, and rules for what disappears when the window gets narrow.

## 2. Specification

**Themes**

- Dark is the default. **Toggle theme** switches the full interface, never only the terminal.
- Both themes define the same colour names; components use the names, never raw colours:

| Name | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--canvas` | `#eef1f2` | `#171b1d` | Window background |
| `--surface`, `--surface-2` | `#f8f9f8`, `#ffffff` | `#1d2224`, `#22282a` | Bars and panels |
| `--terminal` | `#ffffff` | `#111516` | Terminal pane |
| `--text`, `--muted` | `#20242a`, `#717983` | `#e7ece9`, `#919d99` | Text; secondary text |
| `--line`, `--line-strong` | `#dde2e4`, `#ccd3d6` | `#303739`, `#3b4444` | Borders |
| `--accent`, `--accent-soft` | `#167d69`, `#dcece7` | `#55bda7`, `#203a35` | Active state, success, focus |
| `--warning` | `#c27832` | `#dfa061` | Warnings |

- Terminal text uses `--mono`: IBM Plex Mono, then Cascadia Mono, SF Mono, Consolas, any monospace.

**Narrow windows**: remove secondary information instead of overlapping it.

| Window width | What changes |
| --- | --- |
| 820 px or less | The process panel is hidden; tabs get narrower. |
| 560 px or less | The rail narrows; **Split terminal** and **Toggle theme** are hidden; the prompt is shortened with an ellipsis; the status bar keeps only branch and cursor position. |

**Accessibility**

- Every icon-only button has an `aria-label` (and a `title` where it helps).
- Focus is visible: a 2 px accent outline on buttons and the command line.
- Tabs use `role="tab"` and `aria-selected`.

## 3. Implementation

- *Built (24 December 2026):* both themes, the colour names, the two breakpoints and the accessibility rules above.
  *Not yet:* following the system's light or dark preference; user-chosen terminal colour schemes and fonts; automated
  checks for the narrow layouts.

**Where the code lives**

- Colour names and both themes: top of `src/App.css` (`.app` and `.app.dark`).
- Breakpoints: the two `@media` blocks at the end of `src/App.css`.
- Global reset: `src/index.css`.

## 4. Decisions

| Decision | Detail |
|---|---|
| Hide, don't overlap (24 December 2026) | Narrow layouts remove secondary information instead of letting it cover the terminal. |
| Dark by default (24 December 2026) | Matches the Electron window background, so there is no flash on start. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Follow the system theme | Start in the system's light or dark mode instead of always dark. |
