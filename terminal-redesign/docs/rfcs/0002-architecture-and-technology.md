# RFC 0002: Architecture and Technology

- **Status**: Accepted; prototype built (24 December 2026)
- **Module**: Cross-cutting: stack, desktop shell, terminal backend
- **Updated**: 25 December 2026

## 1. Summary

Orbit Terminal is a React interface, built with Vite, inside an Electron window. In the prototype phase Electron only
hosts the page; there is no shell process behind it yet. This RFC records the stack and how the real terminal backend
will be added.

## 2. Specification

```text
Today (prototype)                      Phase 2 (real terminal)

Electron main process                  Electron main process
  └─ BrowserWindow                       ├─ BrowserWindow
       └─ React UI (mocked output)       │    └─ React UI + terminal renderer
                                         └─ pseudo-terminal ──► shell (bash, zsh)
                                              ▲ bytes in/out over the preload bridge
```

- **Interface**: React 19 and TypeScript, built by Vite. Icons from `lucide-react`.
- **Desktop shell**: Electron. The window loads the Vite dev server in development (`VITE_DEV_SERVER_URL`) and the built
  `dist/index.html` otherwise.
- **Security rules for the window** (must hold in every phase):
  - `contextIsolation: true` and `nodeIntegration: false`: the page never gets Node.js directly.
  - The page reaches the system only through what the preload exposes with `contextBridge`. Today that is the platform
    name only.
  - Phase 2 adds a narrow bridge (start a session, write bytes, resize, receive bytes, close), never a general "run any
    Node code" channel.
- **Window**: 1180 × 760 by default, 720 × 480 minimum, hidden-inset title bar, background `#171b1d` (the dark canvas,
  so no white flash on start).
- **Packaging**: `electron-builder`, Linux directory build (`--linux dir`), app ID `com.orbit.terminal`.
- **Checks**: TypeScript (`tsc -b`) and oxlint must pass before a change is done.

## 3. Implementation

- *Built (24 December 2026):* Vite and React app; Electron main and preload with the security rules above; dev and build
  scripts. *Not yet:* pseudo-terminal backend, terminal renderer, native OS menus.

**Where the code lives**

- Electron main process (`electron-main.cjs`): window creation, dev or built page, quit and reopen behaviour.
- Preload (`electron-preload.cjs`): the `contextBridge` object exposed to the page.
- Interface entry (`index.html`, `src/main.tsx`).
- Build settings (`vite.config.ts`, `tsconfig*.json`, `.oxlintrc.json`, `package.json` `build` section).

## 4. Decisions

| Decision | Detail |
|---|---|
| React and Vite (24 December 2026) | Fast to change for a visual prototype. |
| Electron only as the desktop shell for this phase (24 December 2026) | It hosts the page and packages the app; no system access yet. |
| Mocked responses until a pseudo-terminal exists (24 December 2026) | Keeps the prototype honest: nothing looks like it runs when it does not. |
| Context isolation from the start (24 December 2026) | `contextIsolation: true`, `nodeIntegration: false`, preload bridge only. |

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| An Orbit service on servers | Account service, end-to-end encrypted sync store and session relay (RFCs 0005, 0009). The first parts of the product not on the person's machine. |
| Keep the interface runnable in a browser | The same React code serves a web client for live sessions (RFC 0009); system access stays behind the preload bridge or the relay. |
| Local database for history and AI conversations | SQLite in the Electron main process (RFCs 0006, 0008). |
| Shell integration scripts | OSC 133 marks for commands and exit codes (RFC 0006). |
| Shared packages for a second client | Split history, sync, AI and session code into packages used by the desktop app and the VS Code extension (RFC 0012). |
| Extension host process | VS Code extensions run in a separate Node.js process with a partial `vscode` API, never in the window (RFC 0011). |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Which pseudo-terminal library owns the process lifecycle | `node-pty` (Node.js, used with xterm.js in VS Code, Hyper and Tabby) or `portable-pty` (Rust). `node-pty` fits the current Electron stack without a second language. |
| Terminal renderer | xterm.js is the usual choice with `node-pty`; not decided. |
| Server stack for the Orbit service | Not proposed yet; decide with the identity question in RFC 0005. |
