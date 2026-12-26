# RFC 0004: Design, Themes and Layout

- **Status**: Accepted; built (24 December 2026); system theme, terminal colours, colour schemes and fonts added (25 December 2026)
- **Module**: Cross-cutting: colours, type, themes, narrow windows, accessibility
- **Updated**: 25 December 2026 (no menu bar: the menu opens from the rail; colour names for QR codes)

## 1. Summary

One visual system covers the whole interface: a light and a dark theme built from the same colour names, a monospace
type stack for terminal text, and rules for what disappears when the window gets narrow.

## 2. Specification

**Themes**

- **Theme** in Settings: **Follow the system** (the default since 25 December 2026), **Dark** or **Light**. **Toggle theme** switches between dark and light. A theme always switches the full interface and the terminal together.
- Both themes define the same colour names; components use the names, never raw colours:

| Name | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--canvas` | `#eef1f2` | `#171b1d` | Window background |
| `--surface`, `--surface-2` | `#f8f9f8`, `#ffffff` | `#1d2224`, `#22282a` | Bars and panels |
| `--terminal` | `#ffffff` | `#111516` | Terminal pane |
| `--text`, `--muted` | `#20242a`, `#717983` | `#e7ece9`, `#919d99` | Text; secondary text |
| `--line`, `--line-strong` | `#dde2e4`, `#ccd3d6` | `#303739`, `#3b4444` | Borders |
| `--accent`, `--accent-soft` | `#167d69`, `#dcece7` | `#55bda7`, `#203a35` | Active state, success, focus |
| `--warning` | `#c27832` | `#dfa061` | Warnings, running commands |
| `--danger` | `#b83a3a` | `#e06c6c` | Failed commands, destructive buttons |
| `--qr-ink`, `--qr-paper` | `#111516`, `#ffffff` | `#111516`, `#ffffff` | QR codes: dark on light in both themes, as phone cameras read inverted codes badly |

- Terminal text uses `--mono`: IBM Plex Mono, then Cascadia Mono, SF Mono, Consolas, any monospace.
- The terminal has its own 16 colours for each theme, matched to the names above (`src/theme.ts`).
- **Terminal text** (Settings → General): **Colours** picks a colour scheme: Eloterm (the default, above), Solarized,
  Gruvbox, Tomorrow or High contrast. Every scheme has a dark and a light version, so the theme still switches the
  interface and the terminal together; the pane around the text takes the scheme's background (`--terminal` follows
  it). A preview shows both versions. **Font** (any installed monospace font, falling back to the stack above),
  **Font size** (10 to 24), **Line spacing**, **Cursor** (block, bar, underline) and **Blinking cursor**. Changes apply
  to open terminals at once, and the shell is told the new size. These settings sync with the others (RFC 0009).

**Menu**: on Linux and Windows the window has no menu bar, as in code editors: **Menu** (≡) at the top of the rail
opens the same menu (File, Edit, View, Terminal, Help) under the button, and its shortcuts work as before. The Alt key
goes to the shell. macOS keeps its menu at the top of the screen, and the rail shows the brand mark instead.

**Narrow windows**: remove secondary information instead of overlapping it.

| Window width | What changes |
| --- | --- |
| 820 px or less | The side panel is hidden; tabs get narrower. |
| 560 px or less | The rail narrows; **Split terminal** and **Toggle theme** are hidden; the status bar drops the shell and encoding. |

At every width, nothing covers the terminal text, the tabs stop before the top actions, the terminal stays inside its
pane and the page never scrolls sideways.

**Accessibility**

- Every icon-only button has an `aria-label` (and a `title` where it helps).
- Focus is visible: a 2 px accent outline on buttons, inputs and selects.
- Tabs use `role="tab"` and `aria-selected`.

## 3. Implementation

- *Built (24 December 2026):* both themes, the colour names, the two breakpoints and the accessibility rules above.
- *Built (25 December 2026):* following the system theme; the 16 terminal colours per theme; `--danger`; styles for the
  side panels, dialogs, banners and command marks.
- *Built (25 December 2026):* colour schemes and font settings for terminal text; `tests/layout.test.cjs`, part of
  `npm test`, opens the real window at 1200, 800, 540 and 420 px and checks the rules above. It found two faults, both
  fixed: the last column of the terminal was cut off by up to 10 px (xterm's fit counted the pane's padding as room for
  text), and outside a git repository the 560 px rule hid "no repository" and the shell but left the encoding.
  *Not yet:* VS Code colour themes (RFC 0011).
- *Built (25 December 2026):* the menu in the rail instead of a menu bar (`electron/main.cjs` hides the bar and opens
  the menu with `app:popup-menu`). Checked in the real window: the button opens the native menu, and an unknown menu
  name is refused.

**Where the code lives**

- Colour names and both themes: top of `src/App.css` (`.app` and `.app.dark`).
- Terminal colours and schemes: `src/theme.ts`; the settings in `src/components/SettingsDialog.tsx`; applied in
  `src/components/TerminalPane.tsx`. The window follows the system through Electron's `nativeTheme` (`electron/main.cjs`).
- Breakpoints: the two `@media` blocks at the end of `src/App.css`; checked by `tests/layout.test.cjs`.
- Global reset: `src/index.css`.

## 4. Decisions

| Decision | Detail |
|---|---|
| Hide, don't overlap (24 December 2026) | Narrow layouts remove secondary information instead of letting it cover the terminal. |
| Dark by default (24 December 2026) | Matches the Electron window background, so there is no flash on start. Replaced on 25 December 2026. |
| Follow the system theme by default (25 December 2026) | Answers the open question. The window background stays dark while loading. |
| Colour schemes come in dark and light pairs (25 December 2026) | Keeps the rule that one theme switches everything; a dark-only scheme in a light window would look broken. The bundled schemes are MIT-licensed palettes plus Eloterm's own; VS Code themes come with RFC 0011. |
| The menu opens from the rail, not a menu bar (25 December 2026) | Gives the terminal the bar's 25 pixels and matches code editors. It is the same native menu, so its shortcuts and keyboard navigation stay; the bar is hidden rather than auto-hidden, so Alt keeps reaching the shell. |
| The narrow-layout check drives the real window (25 December 2026) | Overlap is a property of the rendered page; a check on the CSS alone would have missed the cut-off column. It skips without a display. |
