# Development guide

How to run, try and check Orbit Terminal on a Linux workstation. Product rules: the RFCs ([index](../rfcs/README.md))
and [`CLAUDE.md`](../../CLAUDE.md).

## 1. Set up

You need Node.js and npm (developed with Node.js 24 and npm 11). From the `terminal-redesign` folder:

```bash
npm install
```

## 2. Run

In the browser:

```bash
npm run dev
```

Open http://localhost:5173.

In the Electron window (starts Vite on port 5174, waits for it, then opens Electron):

```bash
npm run electron:dev
```

Packaged Linux build, written to `dist/` by electron-builder:

```bash
npm run electron:build
```

## 3. Try it

Everything is mocked ([RFC 0003](../rfcs/0003-terminal-workspace.md)). To walk through the prototype:

1. Type `ls`, `pwd` or `git status` in the command line and press Enter. Any other command answers `command not found`.
2. Type `clear`, or press **Clear terminal** in the pane title, to empty the output.
3. Press **New terminal** (+) to add a tab; press × on a tab to close it (the first tab cannot be closed).
4. Press **Split terminal** to open the second pane; × closes it.
5. Press **Toggle theme** to switch between dark and light.
6. Press **Toggle process panel** to hide or show the right-hand panel.
7. Make the window narrower than 820 px, then 560 px, to see what hides ([RFC 0004](../rfcs/0004-design-themes-and-layout.md)).

## 4. Checks

Run both before every commit:

```bash
npm run build
```

```bash
npm run lint
```

There are no automated tests yet ([status](../status.md#not-yet-tested)).

## 5. Troubleshooting

- **Port 5173 or 5174 already in use**: another Vite server is running. Stop it, or run `npm run dev -- --port 5180`.
- **Electron opens a blank window**: `electron:dev` waits for http://localhost:5174 before starting; check that Vite
  started without errors in the same terminal.
