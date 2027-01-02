# RFC 0004: Design, Themes and Layout

- **Status**: Accepted; built (24 December 2026); system theme, terminal colours, colour schemes and fonts added (25 December 2026); full themes and the screensaver added (27 December 2026)
- **Module**: Cross-cutting: colours, type, themes, narrow windows, accessibility
- **Updated**: 2 January 2027 (darker warning and secondary text in the light theme)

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
| `--text`, `--muted` | `#20242a`, `#626a73` | `#e7ece9`, `#919d99` | Text; secondary text |
| `--line`, `--line-strong` | `#dde2e4`, `#ccd3d6` | `#303739`, `#3b4444` | Borders |
| `--accent`, `--accent-soft` | `#167d69`, `#dcece7` | `#55bda7`, `#203a35` | Active state, success, focus |
| `--warning` | `#8f5214` | `#dfa061` | Warnings, running commands |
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
- **Full themes** (in the same **Theme** list): **Phosphor** (dark), **Amber CRT** (dark), **Neon Grid** (dark) and
  **Paper** (light). A full theme has one version. It sets the window colours, the terminal colours and the window's
  dark or light variant together, so the **Colours** list is locked while one is chosen and says which theme set it.
  Each defines every colour name above (`.app.look-<id>`), and text and secondary text reach 4.5:1 on every background.
  Phosphor and Amber CRT imitate old screens: thin scan lines over the terminal, darker edges like a curved tube, and
  a soft glow on its characters. None of it catches the mouse.
- **Prompt** (Settings → General → Terminal text): **Your shell's own** (the default) or **Eloterm themed prompt**:
  blocks for user and machine, folder and git branch, then a mark that turns red after a failed command. It uses the
  terminal's palette in reverse video (a palette colour behind text in the theme's background), so it follows every
  theme and scheme and needs no special font. It is drawn by shell integration in bash, zsh and fish, so it needs
  shell integration on, applies to new terminals, and runs after the person's own prompt setup; turned off, their
  prompt is exactly as their shell sets it. A branch name is shown as text and never run. **Toggle theme** from a full theme goes to plain Dark or Light, the opposite variant.

**Screensaver** (Settings → General → **Screensaver**): **Off** (the default), **Digital rain**, **Starfield** or
**Clock**, starting after 1, 5, 10, 15 or 30 minutes without typing or using the mouse. **Preview** in Settings and
**View → Start Screensaver** show it at once. It covers the whole window in the theme's own colours and says how many
sessions keep running. It is not a lock: any key, click, scroll or touch brings the window back. That key is held back,
so it never reaches the shell, and the focused terminal gets the focus back. Sessions keep running in the host the whole
time (RFC 0002). With the system's Reduce Motion on, the rain and the stars are drawn once and stay still, and the clock
stops moving to a new place every 20 seconds.

**Menu**: on Linux and Windows the window has no menu bar, as in code editors: **Menu** (≡) at the top of the rail
opens the same menu (File, Edit, View, Terminal, Help) under the button, and its shortcuts work as before. The Alt key
goes to the shell. macOS keeps its menu at the top of the screen, and the rail shows the brand mark instead.

**Help** holds links to what exists and nothing that would need a new feature: **Documentation**, **Keyboard
Shortcuts Reference** (RFC 0003), **Show Release Notes** (this version's release), **Report Issue** (a new GitHub issue
with the version and system filled in, sent only if the person submits it), **Search Feature Requests** (issues
labelled `enhancement`), **View License** (MIT), **Privacy Statement** (RFC 0010), **Toggle Developer Tools**, **Open
Process Explorer** (the Processes panel), the update item, and **About Eloterm**. The update item names the next step:
**Check for Updates…**, then **Download Update**, **Install Update** or **Restart to Update** (RFC 0002).

**Active tab**: marked as in VS Code: a 2 px `--accent` line along its top, `--text` for its title, and the terminal's own
background (`--terminal`) down into the terminal, so the line under the tab bar stops at its edges. The other tabs use
`--muted` on the bar and show `--surface-2` and `--text` under the mouse.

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
- *Built (27 December 2026):* the full themes and the screensaver. `tests/themes.unit.test.cjs` checks that every full
  theme defines every colour name, its text contrast, its 16 terminal colours, and that Electron gets the right variant.
  Checked in the real window with `npm run smoke`: each theme, each screensaver, the idle start, and a key typed over
  the screensaver (it closed the screensaver and did not reach the shell; the next key did).
  *Not yet:* a screensaver that locks the window; full themes from extensions.
- *Built (27 December 2026):* the themed prompt (`ELOTERM_PROMPT=themed` from the host, drawn by
  `electron/shell-integration/`) and the darker edges of the CRT themes. Tested in `tests/themes.unit.test.cjs`
  (palette contrast, which shells get it, and real bash with a branch named `x$(id>PWNED)`, which shows as text) and in
  the real window with Phosphor. *Not yet:* tried in real zsh and fish (not installed on the test machine).
- *Built (27 December 2026):* the Help menu above and the About box (`buildMenu` in `electron/main.cjs`); the update
  item is rebuilt when the update moves to another step.
- *Built (25 December 2026):* the menu in the rail instead of a menu bar (`electron/main.cjs` hides the bar and opens
  the menu with `app:popup-menu`). Checked in the real window: the button opens the native menu, and an unknown menu
  name is refused.

- *Built (31 December 2026):* the active tab's top line and its join with the terminal (`.topbar` and `.tab` in
  `src/App.css`). Checked in the real window in every theme.

**Where the code lives**

- Colour names and both themes: top of `src/App.css` (`.app` and `.app.dark`).
- Terminal colours and schemes: `src/theme.ts`; the settings in `src/components/SettingsDialog.tsx`; applied in
  `src/components/TerminalPane.tsx`. The window follows the system through Electron's `nativeTheme` (`electron/main.cjs`).
- Full themes: `LOOKS` in `src/theme.ts`, `.app.look-<id>` and the scan lines (`.app.crt`) in `src/App.css`; their
  variant for Electron in `electron/lib/looks.cjs`.
- Screensaver: `src/components/Screensaver.tsx`, the idle timer and the held-back key in `src/App.tsx`, the menu item in
  `electron/main.cjs`, the `screensaver` setting in `electron/lib/settings.cjs`.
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
| Full themes are one version and set the window's variant (27 December 2026) | A theme made to look like a green or amber screen has no honest light version, so these are whole themes beside Dark and Light rather than colour schemes, which must come in pairs. Choosing one sets Electron's `nativeTheme` to its variant, so native menus and scroll bars match. |
| The screensaver is off by default and is not a lock (27 December 2026) | It covers the screen; it does not protect it. Locking would need the system password, which Eloterm does not handle. The key that ends it is held back, so a key pressed only to wake the window never runs in a shell. |
| Help links only to what exists (27 December 2026) | Modelled on VS Code's Help menu, keeping the items that open a real page or a part of Eloterm; Welcome, walkthroughs, tips and a command palette would be new features, so they are left out rather than shown as empty items. |
| The themed prompt is opt-in and drawn by shell integration (27 December 2026) | Eloterm runs the person's own shell (RFC 0001), so it never changes their prompt unasked. When asked, the integration that already marks each command draws it, after their own setup; reverse video keeps it readable in every theme without choosing text colours per theme. No git status in it, as that can be slow in large repositories. |
| The active tab is marked as in VS Code (31 December 2026) | The background alone was too close to the bar's to find at a glance, above all in the light themes. A line on top is a second sign besides colour, and joining the tab to the terminal shows which tab the terminal belongs to. |
| Warning and secondary text are darker in the light theme (2 January 2027) | They were 3.3:1 and 4.2:1 on the panels, under the 4.5:1 that small text needs (WCAG AA). `tests/themes.unit.test.cjs` now checks the light and dark themes as well as the full themes. |
