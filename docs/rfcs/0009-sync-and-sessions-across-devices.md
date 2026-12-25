# RFC 0009: Sync and Sessions Across Devices

- **Status**: Accepted; built (25 December 2026)
- **Module**: Orbit service (sync, continuing sessions on another device)
- **Needs**: RFC 0005 (an account), RFC 0006 (history), RFC 0010 (encryption)
- **Updated**: 25 December 2026 (saved workspaces sync)

## 1. Summary

Signed in, a person can move to another device and continue where they left off. This means two different things,
built in this order: first **sync** (settings, themes, history, AI conversations, saved workspaces follow the person),
then **live sessions** (a shell still running on one machine can be opened from another). This turns Orbit Terminal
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
| **Your own machine as host** (proposed first) | A small background service (Orbit host) keeps sessions running on the person's machine, like `tmux`, and connects out to an Orbit relay; other devices attach through the relay, end-to-end encrypted. | Machine must be on. Cheap to run; the relay sees only encrypted traffic. |
| **Cloud workspaces** (later, if wanted) | Orbit runs sessions in containers or virtual machines it hosts. | Always available, but expensive and a large security responsibility (we hold people's code and run their commands). |

- Sessions survive closing the window on the host machine; reopening (on any device) shows the same tabs and scrollback.
- Attaching from a second device asks for approval on the host the first time; **Signed-in devices** can revoke it.
- Two devices can view the same session; one types at a time.

**Other devices** need a client: the React interface can run in a browser as well as in Electron, so a **web client**
(and later phones and tablets) is possible with the same code ([RFC 0002](0002-architecture-and-technology.md)).

## 3. Implementation

*Built (25 December 2026), part A, sync:*

- Account panel → **Sync this device**: the first device makes a random sync key, keeps it in the keychain and shows the
  **recovery key** (`ORBIT-…`) once; *Show recovery key* shows it again. Another device signs in, turns sync on and enters
  the recovery key or a **pairing code** from *Add a device* (one use, ten minutes). A wrong key is refused before use.
- What syncs, each with its own switch: settings and themes (not the workspace, *keep sessions running*, the server
  address, shell-integration consent or the AI folder), command history (without output, secrets masked again before
  sending), AI conversations, personal skills, saved workspaces (names, tab titles and folders; RFC 0003). Never: keys,
  tokens, passwords.
- Items are AES-256-GCM encrypted on the device with their kind and id as additional data; the server stores
  ciphertext and a version number. Each round pulls, then pushes; it runs shortly after commands, every two minutes and
  on *Sync now*. Last writer wins; a deleted history entry or saved workspace stays deleted everywhere (a deleted
  workspace travels as an encrypted marker, so the server cannot tell a deletion from an edit).

*Built (25 December 2026), part B, live sessions:*

- Account panel → **Share running sessions through the Orbit relay**: the Orbit host connects out to the relay as this
  device (its token from the keychain). Another device of the same account (the web client at `<server>/web/`, or
  another client speaking the same protocol) asks to attach; the panel shows its name and fingerprint with **Allow** or
  **Deny**. Approved devices are listed with **Remove**.
- Each device has a long-term X25519 identity key; the host pins an approved device's key and the web client pins the
  host's. Frames are AES-256-GCM with a key per direction from HKDF over both sides' fresh nonces, numbered so a replay
  ends the connection. A changed key asks again, flagged.
- Other devices can list, view and type (taking control from whoever typed last), never in private tabs; they cannot
  start or end sessions, run commands or read output tails. Sessions keep running while the window is closed.
- **Web client**: sign in, pick a machine, open its terminals in the browser.

*Not yet:* merging settings field by field (the whole settings item is last writer wins);
phone layouts for the web client; opening another machine's sessions from the desktop app (only the web client does
today); cloud workspaces; self-hosting guide beyond [running the server](../operations/server.md).

**Where the code lives**

- Encryption: `electron/lib/e2e.cjs` (Node) and `src/web/e2e.ts` (browser), the same algorithms.
- Sync: `electron/features/sync.cjs`; server store and routes in `server/db.cjs` and `server/index.cjs`.
- Live sessions: `electron/host/remote.cjs` (host side), the relay in `server/index.cjs`, web client in `web.html` and
  `src/web/`.
- Window: `src/components/AccountPanel.tsx`.
- Tests: `tests/service.unit.test.cjs` (sync between devices, pairing, recovery, the server sees only ciphertext) and
  `tests/remote.test.cjs` (a real host, the relay and a second device: approval, private tabs, typing, refused requests,
  replay, key change, other accounts).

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

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Cloud workspaces at all | Only if people ask and will pay; it is a different business (hosting). |
| Free and paid | Local terminal free; sync, relay and hosted AI possibly paid. Not decided. |
| Self-hosting the service | Offer the sync server and relay for self-hosting; good for companies. |
| Web and phone clients | Web client with Part B; phones after. |
