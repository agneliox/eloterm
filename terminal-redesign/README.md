# Orbit Terminal

Orbit Terminal is an interactive desktop terminal emulator redesign prototype built with React, Vite, and Electron.

## Scope

- Terminal workspace with tabs and split panes
- Command input and local mock command history
- Process and session status panel
- Dark and light themes
- Responsive desktop and narrow-window layouts
- Electron shell for local desktop packaging

Real shell and pseudo-terminal integration are not implemented yet. This prototype establishes the UI and interaction foundation.

## Run

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

## Validate

```bash
npm run build
npm run lint
```

## Electron

```bash
npm run electron:dev
npm run electron:build
```

## Documentation

- [Documentation map](docs/README.md)
- [Terminal workspace RFC](docs/rfcs/0001-terminal-workspace.md)
- [Status](docs/status.md)
