# Implementation status

What runs today, how it is checked and what is still missing. Per-area detail (what is built, *Not yet* items and
where the code lives) is in each RFC's *Implementation* section ([index](rfcs/README.md)); the plan is in
[roadmap.md](roadmap.md).

Updated: 25 December 2026

## How it is checked

By hand before each commit: `npm run build` (TypeScript and the Vite production build) and `npm run lint` (oxlint).
Both passed on 25 December 2026. There are no automated tests yet. See
[development/guide.md](development/guide.md#4-checks).

## Built and tested

| Area | State | RFC |
| --- | --- | --- |
| Terminal workspace: tabs, split pane, command line with four mock commands, clear, process panel, status bar | Built (prototype, mocked); renders in the desktop browser preview | [0003](rfcs/0003-terminal-workspace.md) |
| Dark and light themes, narrow-window layouts, accessibility labels | Built | [0004](rfcs/0004-design-themes-and-layout.md) |
| Vite and React build, Electron main and preload | Built; production build passes | [0002](rfcs/0002-architecture-and-technology.md) |

## Not yet tested

- The Electron desktop window on this Linux workstation (`npm run electron:dev`) and the packaged build
  (`npm run electron:build`).
- The narrow layouts and the interactions, by automated tests.

## Gaps

- No real shell or pseudo-terminal: every response is mocked ([RFC 0002](rfcs/0002-architecture-and-technology.md)).
- All tabs share one output; process panel and status bar figures are fixed text ([RFC 0003](rfcs/0003-terminal-workspace.md)).
- No keyboard shortcuts, command history or saved sessions.
- The code still uses the name "Terminal Studio" in places, and the prompt and paths are hard-coded examples
  ([RFC 0001](rfcs/0001-product-vision-and-scope.md#5-open-questions)).
- `electron-builder` writes to `dist/` by default, the same folder as the Vite build that it packages (`dist/**/*`).
  Not tried yet; an output folder of its own (`build.directories.output`) is probably needed.
- Leftover files from the Vite starter that nothing uses: `src/assets/hero.png`, `src/assets/react.svg`,
  `src/assets/vite.svg`, `public/icons.svg`.
