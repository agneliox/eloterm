# Eloterm: rules for working on this project

Read these before changing anything:
- **`docs/README.md`**: the documentation map and how we document.
- **`docs/rfcs/`**: the source of truth, one RFC per module or cross-cutting area (index in `docs/rfcs/README.md`).
  Read the RFC of the area you change.
- **`docs/status.md`**, **`docs/roadmap.md`**: what runs today and what comes next.
- **`docs/development/guide.md`**: how to run, try and check the code.

## Keep everything consistent
When a feature, rule or decision changes, update in the same commit:
1. the code,
2. the area's RFC in `docs/rfcs/`: *Specification* if a rule changed, *Implementation* (what is built, *Not yet*, where the
   code lives), a dated row in *Decisions*, and the *Updated* date; a new module or cross-cutting area gets a new RFC with
   the next number (template in `docs/rfcs/README.md`),
3. `docs/rfcs/README.md` when a status changes or an RFC is added; `docs/status.md` and `docs/roadmap.md` when something
   is finished or the plan moves; the root `README.md` when modules, layout or how to run change,
4. this file if a working rule changes.
Never let the code silently contradict an RFC. If they disagree, ask which one is right.
Code comments cite the RFC (`(RFC 0003)`), not section numbers.

## Principles
- **Sessions live in the host.** Shells run in the Eloterm host (`electron/host/`), never in the window; the window asks
  the host through the allowed list in `electron/main.cjs` (RFC 0002).
- **Emulator, not shell.** Eloterm is the window; it runs the person's own shell (RFC 0001).
- **Locked-down window.** `contextIsolation: true`, `nodeIntegration: false`; the page reaches the system only through a
  narrow preload bridge (RFC 0002).
- **One colour system.** Components use the colour names in `src/App.css`, never raw colours; both themes define every
  name (RFC 0004).
- **The server never reads people's data.** Synced data and live-session traffic are end-to-end encrypted on the
  devices; the Eloterm server (`server/`) stores and passes on ciphertext only, and secrets never sync (RFC 0009, RFC 0010).
- **Hide, don't overlap.** Narrow windows remove secondary information instead of covering the terminal (RFC 0004).
- **Extensions run in the extension host.** VS Code extensions run in their own process (`electron/extensions/host.cjs`),
  never in the window or the main process, and reach Eloterm only through the manager's narrow calls (RFC 0011).
- **The command line is a host client.** `cli/` asks the same Eloterm host as the window and never runs shells itself
  (RFC 0013).
- **One codebase for the VS Code extension.** `apps/vscode/` bundles the desktop app's own files from `electron/lib`,
  `electron/ai` and `electron/features`; code those files keep window-free, so the extension can use it (RFC 0012).

## Checks
`npm run build`, `npm run lint` and `npm test` must pass before a change is done. After changing the window, run
`npm run smoke` and look at the screenshot. After `npm install` or an Electron upgrade, node-pty is rebuilt for Electron
(`npm run rebuild-native`).
