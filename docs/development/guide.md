# Development guide

How to run, try and check Orbit Terminal on a Linux workstation. Product rules: the RFCs ([index](../rfcs/README.md))
and [`CLAUDE.md`](../../CLAUDE.md).

## 1. Set up

You need Node.js and npm (developed with Node.js 24 and npm 11), and a C/C++ toolchain with Python 3 to build node-pty
for Electron. On Debian:

```bash
sudo apt install build-essential python3 libsecret-tools
```

`libsecret-tools` gives `secret-tool`, which keeps API keys and tokens in the system keychain (RFC 0010).

From the repository root:

```bash
npm install
```

`npm install` rebuilds node-pty for Electron. If npm skipped it, or after upgrading Electron:

```bash
npm run rebuild-native
```

## 2. Run

The desktop app with live reload (Vite on port 5174, then Electron):

```bash
npm run electron:dev
```

The desktop app from a production build:

```bash
npm run electron:start
```

Packaged Linux build, written to `release/`:

```bash
npm run electron:build
```

`npm run dev` serves the page alone in a browser; it says the terminal needs the desktop app, because only the desktop
app can start shells.

Sessions run in the **Orbit host**, a background process. It keeps running after the window closes while sessions
exist. To stop it and every session: **File → End All Sessions and Quit**.

## 3. Try it

1. On first start, answer **Turn on shell integration?** with **Turn on**, then open a new terminal (Ctrl+Shift+T).
2. Run `ls`, then `false`. A green and a red dot appear at the right of each command and in the scrollbar; click one
   to copy it or put it on the line.
3. Press Ctrl+R: **Search history** lists both commands. Type to filter; Enter puts the command on the line.
4. Run ` echo hidden` (with a leading space): it is not in the history.
5. Press Ctrl+Shift+P for a private terminal: nothing run there is recorded.
6. Press Ctrl+Shift+D to split; run `sleep 60` in one pane and watch **Processes** on the right.
7. Close the window, start it again: the same tabs and output come back.
8. Make the window narrower than 820 px, then 560 px, to see what hides ([RFC 0004](../rfcs/0004-design-themes-and-layout.md)).

## 4. Checks

Run these before every commit:

```bash
npm run build
```

```bash
npm run lint
```

```bash
npm test
```

`npm test` runs `tests/unit.test.cjs` with Node and `tests/host.test.cjs` with Electron's Node (node-pty is built for
Electron). The host tests start real Bash sessions in a temporary home folder.

After changing the window, run the smoke check: it builds, opens the real window in temporary folders (your settings and
history are not touched), and saves a screenshot.

```bash
ORBIT_CONFIG_DIR=/tmp/orbit-smoke/config ORBIT_DATA_DIR=/tmp/orbit-smoke/data ORBIT_RUNTIME_DIR=/tmp/orbit-smoke/run npm run smoke
```

`ORBIT_SMOKE_INPUT='ls\r'` also types into the first terminal; `ORBIT_SMOKE_SCREENSHOT=/path/shot.png` chooses the file.

## 5. Troubleshooting

- **`Cannot find module ... pty.node` or "was compiled against a different Node.js version"**: run
  `npm run rebuild-native`.
- **Port 5174 already in use**: another `electron:dev` is running. Stop it.
- **Sessions from an old version keep coming back**: the host from before is still running. **File → End All Sessions
  and Quit**, then start again.
- **No history and "shell integration off" in the status bar**: turn it on in **Settings → General**, then open a new
  terminal.
- **"Could not save to the system keychain"**: install `libsecret-tools` and make sure a keyring (GNOME Keyring, KWallet)
  is running.
