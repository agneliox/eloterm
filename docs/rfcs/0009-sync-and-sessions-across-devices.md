# RFC 0009: Sync and Sessions Across Devices

- **Status**: Accepted; built (25 December 2026)
- **Module**: Eloterm service (sync, continuing sessions on another device)
- **Needs**: RFC 0005 (an account), RFC 0006 (history), RFC 0010 (encryption)
- **Updated**: 2 January 2027 (notices on the phone; following agents from it; runbooks and production hosts sync)

## 1. Summary

Signed in, a person can move to another device and continue where they left off. This means two different things,
built in this order: first **sync** (settings, themes, history, AI conversations, saved workspaces follow the person),
then **live sessions** (a shell still running on one machine can be opened from another). This turns Eloterm
from a desktop app into a service, so it needs servers of its own.

## 2. Specification

**Part A: Sync** (phase 1)

- What syncs: settings and themes, saved workspaces (tabs, splits, folders, SSH hosts), command history (RFC 0006), AI
  conversations, skills and MCP server lists (without their secrets) (RFC 0008).
- What never syncs: passwords, API keys, private keys, provider tokens. Each device keeps its own in its keychain.
- **End-to-end encrypted**: data is encrypted on the device with a key the server never has. The server stores and
  passes on encrypted blobs only. A new device gets the key from an existing device (scan a code) or from a recovery
  key the person keeps. Losing all devices and the recovery key loses the synced data, by design.
- Sync is off until the person turns it on, and can be turned on per kind of data.
- Works offline; changes merge when the device is back online.

**Part B: Live sessions** (phase 2)

A running shell lives on one machine. "Continue on another device" means reaching that machine:

| Option | How | Cost and risk |
| --- | --- | --- |
| **Your own machine as host** (proposed first) | A small background service (Eloterm host) keeps sessions running on the person's machine, like `tmux`, and connects out to an Eloterm relay; other devices attach through the relay, end-to-end encrypted. | Machine must be on. Cheap to run; the relay sees only encrypted traffic. |
| **Cloud workspaces** (later, if wanted) | Eloterm runs sessions in containers or virtual machines it hosts. | Always available, but expensive and a large security responsibility (we hold people's code and run their commands). |

- Sessions survive closing the window on the host machine; reopening (on any device) shows the same tabs and scrollback.
- Attaching from a second device asks for approval on the host the first time; **Signed-in devices** can revoke it.
- **Pair a phone with a QR code**: instead of signing in on the phone and pressing Allow, the person shows a QR code on
  the machine and scans it. The code signs the phone in (a device link, RFC 0005) and lets it into this machine once,
  without the Allow step. It lasts five minutes, works once, and holds a secret the server never sees, and a hash of
  the machine's key, so neither a dishonest relay nor another machine can stand in for either side.
- Two devices can view the same session; one types at a time.
- **Notices on the phone**: an approved device can ask to be told when a long command ends (the same commands, wording
  and minimum time as on the computer, RFC 0003) and, when it may follow agents (RFC 0008), when one needs the person,
  finishes or fails.
  - Only while the person is **away**: two minutes without the keyboard or mouse, a locked screen, or no Eloterm window
    open. A notice waits for that; using the computer after the command ended drops it. An agent's question is kept
    until it is answered.
  - The computer sends it **straight to the phone's push service** (Google, Apple, Mozilla or Microsoft), encrypted for
    that browser. The Eloterm server takes no part and learns nothing; the push service sees when a notice is sent, the
    computer's network address and a padded size, never the text.
  - Turned on from the phone, per machine, with **Send a test** and **Turn off**. Removing the device on the computer ends
    its notices. Secrets are masked, as the text can appear on a lock screen; private tabs never notify.
  - Tapping a notice opens that terminal, or the list of agents.

**Other devices** need a client: the React interface can run in a browser as well as in Electron, so a **web client**
(and later phones and tablets) is possible with the same code ([RFC 0002](0002-architecture-and-technology.md)).

## 3. Implementation

*Built (25 December 2026), part A, sync:*

- Account panel → **Sync this device**: the first device makes a random sync key, keeps it in the keychain and shows the
  **recovery key** (`ELOTERM-…`) once; *Show recovery key* shows it again. Another device signs in, turns sync on and enters
  the recovery key or a **pairing code** from *Add a device* (one use, ten minutes). A wrong key is refused before use.
- What syncs, each with its own switch: settings and themes (not the workspace, *keep sessions running*, the server
  address, shell-integration consent or the AI folder), command history (without output, secrets masked again before
  sending), AI conversations, personal skills, saved workspaces (names, tab titles and folders; RFC 0003),
  runbooks (RFC 0014), hosts marked as production (RFC 0003). Never: recordings (RFC 0015), keys,
  tokens, passwords.
- Items are AES-256-GCM encrypted on the device with their kind and id as additional data; the server stores
  ciphertext and a version number. Each round pulls, then pushes; it runs shortly after commands, every two minutes and
  on *Sync now*. Settings merge **field by field**: each setting carries the time it last changed, so a theme changed on
  one device and an AI setting changed on another both survive; for one field, the newest change wins. Other kinds are
  last writer wins; a deleted history entry or saved workspace stays deleted everywhere (a deleted
  workspace travels as an encrypted marker, so the server cannot tell a deletion from an edit).

*Built (25 December 2026), part B, live sessions:*

- Account panel → **Share running sessions through the Eloterm relay**: the Eloterm host connects out to the relay as this
  device (its token from the keychain). Another device of the same account (the web client at `<server>/web/`, or
  another client speaking the same protocol) asks to attach; the panel shows its name and fingerprint with **Allow** or
  **Deny**. Approved devices are listed with **Remove**.
- Each device has a long-term X25519 identity key; the host pins an approved device's key and the web client pins the
  host's. Frames are AES-256-GCM with a key per direction from HKDF over both sides' fresh nonces, numbered so a replay
  ends the connection. A changed key asks again, flagged.
- Other devices can list, view and type (taking control from whoever typed last), never in private tabs; they cannot
  start or end sessions, run commands or read output tails. Sessions keep running while the window is closed.
- **Web client**: sign in, pick a machine, open its terminals in the browser. On a phone (a touch screen or a narrow
  window) it shows a row of keys a phone keyboard lacks (Esc, Tab, Ctrl, arrows, `|`, `~`, `/`, `-`), a smaller font,
  tabs that scroll sideways, and the terminal shrinks when the on-screen keyboard opens.
- **Other machines from the desktop app**: Account panel → **Your other machines** lists this account's machines that
  share their sessions, with **Open**. This device asks to attach with the same identity key its own host uses; while it
  waits, the panel shows both fingerprints to compare. Once allowed, each shared terminal of that machine opens as a tab
  named `<machine>: <tab>`; typing takes control by itself, and closing the tab only stops viewing (the session keeps
  running there). **Disconnect** closes them all. The other machine's key is pinned after the first welcome; a changed
  key stops the connection.
- **Self-hosting**: [Self-hosting the Eloterm service](../operations/self-hosting.md) for teams that run their own server,
  also as a container (`deploy/server/`).
- *Built (25 December 2026):* a test server at `https://orbit.nkuvu.com` (`https://terminal.nkuvu.com` since 27 December 2026) with passkey sign-in; the relay accepts
  WebSocket connections through its HTTPS proxy ([running it](../operations/server.md)).

- *Built (25 December 2026), after the end-to-end test:* a device asking to attach is announced outside the panel: a
  system notification (clicking it opens the Account panel) and a count on the Account button in the rail; the panel
  scrolls a new request into view. Before, the request sat at the bottom of the Account panel and was easy to miss.
  The web terminal now fits its page (its padding moved onto the terminal, where the fit add-on accounts for it; the
  page used to scroll by a few pixels both ways).
- Checked end to end by `tests/web.e2e.cjs` (`npm run test:e2e`): the real desktop app and a real browser through an
  Eloterm server, with both passkey and code sign-in, approval after comparing fingerprints, and a command typed in the
  browser running on the machine (about 270 ms there and back, both through the test server and on `localhost`).

- *Built (25 December 2026):* **Pair a phone with a QR code** (Account panel, while sharing says *Connected.*). The QR
  code opens `<server>/web/#pair=<link>.<machine>.<secret>.<key tag>`. The link is a one-time device link (RFC 0005);
  the secret (128 bits) is made by the host and kept only while the code is shown; the key tag is 128 bits of the
  SHA-256 of the host's identity key. Everything after `#` stays in the phone's browser, which removes it from the
  address bar at once. The web client signs in with the link (unless it is already in that account), sends in its
  hello an HMAC-SHA256 of its own public key under the secret, and stops if the machine's key does not match the tag.
  The host checks the proof in constant time: a right proof stands for Allow, once (the device is approved and pinned
  as usual, and the panel says it joined); a wrong, late or second proof falls back to asking the person. **Cancel**
  drops both the secret and the link. The phone shows *Pairing with your computer…* meanwhile.
- Checked by `tests/remote.test.cjs` (a forged proof asks; the right proof opens at once and is remembered; a second use
  asks; a cancelled code does nothing; pairing needs sharing on) and `tests/web.e2e.cjs` flow C (a browser with nothing
  stored opens the app's QR address: signed in and let in with no passkey and no Allow, a command runs, the secret is
  gone from the address bar, and the same QR code is refused a second time). The QR code in the screenshot decodes
  (QR version 8, 148 characters with the test server's address).

- *Built (2 January 2027):* notices on the phone. The web client's service worker makes the push address; the address, its
  keys and the key pair that signs for it (VAPID, made in the browser) reach each machine through the end-to-end
  encrypted channel (`push:subscribe`) and are kept with the approved device in the host's configuration. The host
  encrypts with RFC 8291 and signs with RFC 8292, using Node's own cryptography. It contacts only the browsers' known push
  services, never another address a device names. While a notice waits, the host asks the window every ten seconds how
  long the computer has been idle; on GNOME that comes from the desktop itself, because Electron's figure stays at zero
  under Wayland. The web client can be added to a phone's home screen (`public/web.webmanifest`).
- Checked by `tests/phone-notices.unit.test.cjs` (the example in RFC 8291 byte for byte, the signature, refused
  addresses, when the person is away, the service worker), `tests/remote.test.cjs`, and `tests/web.e2e.cjs` flow D: real
  Chrome received a test and a failed command's notice through Google's push service. *Not yet:* tried on a real phone;
  iPhone and iPad (only from the Home Screen, where the person signs in again); away detection on Linux desktops other
  than GNOME, where Electron's figure is used.

- *Built (2 January 2027):* runbooks sync as a kind of their own, with a tick in the Account panel, and production hosts
  with the settings. Checked by `tests/service.unit.test.cjs`.

*Not yet:* cloud workspaces (only if wanted, see open questions); phone apps.

**Where the code lives**

- Encryption: `electron/lib/e2e.cjs` (Node) and `src/web/e2e.ts` (browser), the same algorithms.
- Sync: `electron/features/sync.cjs`; server store and routes in `server/db.cjs` and `server/index.cjs`.
- Live sessions: `electron/host/remote.cjs` (host side), the relay in `server/index.cjs`, web client in `web.html` and
  `src/web/`.
- Landing page: `server/site/index.html`, served at `/` by `landing()` in `server/index.cjs`.
- Other machines from the desktop app: `electron/features/remote-machines.cjs`; the main process (`electron/main.cjs`)
  lists their sessions with this machine's and sends `remote:` requests there.
- Pairing by QR code: `remote:pair-start` and the proof check in `electron/host/remote.cjs`, `sync:pair-device` in
  `electron/features/sync.cjs`, the QR code in `src/components/QrCode.tsx`, the `#pair=` handling in
  `src/web/WebApp.tsx` and `pairProof`/`keyTag` in `src/web/e2e.ts`.
- Notices on the phone: `electron/host/phone-notices.cjs` (when), `electron/lib/push.cjs` (encryption and sending),
  `electron/lib/command-notice.cjs` (wording), `electron/lib/idle.cjs`; in the browser `src/web/push.ts`,
  `src/web/Notices.tsx` and `public/web-sw.js`.
- Agents from another device: RFC 0008.
- Window: `src/components/AccountPanel.tsx`; phone layout in `src/web/WebApp.tsx` and `src/web/web.css`.
- Tests: `tests/service.unit.test.cjs` (sync between devices, pairing, recovery, the server sees only ciphertext) and
  `tests/remote.test.cjs` (a real host, the relay and a second device: approval, private tabs, typing, refused requests,
  replay, key change, other accounts) and `tests/viewer.test.cjs` (the desktop app opening another machine: approval,
  remote tabs, typing that takes control, closing a tab without ending the session, the pinned key) and
  `tests/web.e2e.cjs` (the real app and a real browser, end to end; `npm run test:e2e`).

## 4. Decisions

| Decision | Detail |
|---|---|
| Sync first, live sessions second (25 December 2026) | Sync is most of the value and far simpler. Both were built the same day. |
| End-to-end encryption for everything synced (25 December 2026) | History and AI conversations hold secrets; the server must not be able to read them. |
| Secrets never sync (25 December 2026) | Each device keeps its own keys and tokens. |
| Own machine as the first host for live sessions (25 December 2026) | Avoids running people's code on our servers. |
| One sync key per account; recovery key and pairing codes (25 December 2026) | The recovery key is the key itself in a typable form with a checksum; a pairing code is stretched with scrypt into a lookup id and a wrapping key, so the server learns neither. |
| Command output does not sync (25 December 2026) | Output can hold anything; it stays on the device that ran it, as with remote devices. |
| Saved workspaces sync; the current layout does not (25 December 2026) | A saved workspace is titles and folders, useful on any machine; the current layout points at this machine's running sessions. |
| Per-device settings stay local (25 December 2026) | The workspace, server address, keep-running and consent describe this machine, not the person. |
| Long-term identity keys pinned after the first approval (25 December 2026) | Throwaway keys per connection would let a dishonest relay sit in the middle unnoticed; pinned keys plus fingerprints on both screens catch it. |
| Remote devices view and type, but cannot start, end or run (25 December 2026) | Keeps the blast radius of a stolen device small; the person on the machine stays in charge. |
| The web client first, from the same server (25 December 2026) | Any device with a browser can attach; phone apps later. |
| Settings merge field by field (25 December 2026) | Each setting keeps its own change time; the whole-item last writer lost changes made on two devices between syncs. Older devices' whole-settings items are still read. |
| A phone layout for the web client, not a phone app (25 December 2026) | A key row and a layout that follows the on-screen keyboard make a phone usable today with no store review. |
| The desktop app views other machines as a relay viewer, with the same identity key as its host (25 December 2026) | One protocol for web and desktop; one fingerprint per device. Remote sessions are ordinary tabs; closing one only stops viewing, since a viewer may not end sessions. |
| A device waiting for approval is announced outside the panel (25 December 2026) | The approval is the security check, and it only works if the person sees it: a system notification and a count on the Account button. The panel is not opened by itself, so a request never moves the layout while someone types. |
| A pairing QR code stands for Allow, once (25 December 2026) | Comparing fingerprints on a phone is the step people skip. Scanning a code shown on the machine proves the phone was in front of it; the proof binds the phone's own key, so the relay can neither forge it nor reuse it for another key, and the key tag lets the phone check the machine in return. Anything that does not prove it falls back to Allow or Deny, so a failed pairing never lets anyone in. |
| Extensions sync as a list, their code does not (26 December 2026) | The extensions installed from Open VSX and their settings travel with the encrypted settings; each device downloads an extension only when the person chooses it there ([RFC 0011](0011-vs-code-extensions.md)). Code from a file never syncs. |
| A landing page at `/` that is a small terminal (27 December 2026) | The server's address used to redirect to the web client. It now shows a page you type commands into: install, features, the four themes, the three screensavers (rain, a warp starfield, a drifting clock) and home, signed with a pixel heart. It is one HTML file with one inline script, allowed by its hash; it loads nothing from other sites and sends nothing back. The web client stays at `/web/`. |
| The computer sends notices itself, not the Eloterm server (2 January 2027) | The address and keys already have an encrypted way to the computer, so the server need not know who gets notices, or when. It also works with any self-hosted server unchanged. |
| The browser makes the signing key and shares it with the person's machines (2 January 2027) | A browser keeps one push subscription per site, tied to one key; one key per machine would let only one machine send. |
| A phone is told only when the person is away (2 January 2027) | At the computer, the desktop notification already says it; two for everything would teach people to ignore both. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Cloud workspaces at all | Only if people ask and will pay; it is a different business (hosting). |
| Free and paid | Local terminal free; sync, relay and hosted AI possibly paid. Not decided. |
| Phone apps | The web client has a phone layout; native apps only if people ask. |
