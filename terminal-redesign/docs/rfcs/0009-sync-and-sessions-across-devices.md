# RFC 0009: Sync and Sessions Across Devices

- **Status**: Proposed (25 December 2026)
- **Module**: Orbit service (sync, continuing sessions on another device)
- **Needs**: RFC 0005 (an account), RFC 0006 (history), RFC 0010 (encryption)
- **Updated**: 25 December 2026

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

*Not yet:* everything. Needs the Orbit service (account, sync store, relay) and a place to run it
(`docs/operations/` when it exists).

## 4. Decisions

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| Sync first, live sessions second | Sync is most of the value and far simpler. |
| End-to-end encryption for everything synced | History and AI conversations hold secrets; the server must not be able to read them. |
| Secrets never sync | Each device keeps its own keys and tokens. |
| Own machine as the first host for live sessions | Avoids running people's code on our servers. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Cloud workspaces at all | Only if people ask and will pay; it is a different business (hosting). |
| Free and paid | Local terminal free; sync, relay and hosted AI possibly paid. Not decided. |
| Self-hosting the service | Offer the sync server and relay for self-hosting; good for companies. |
| Web and phone clients | Web client with Part B; phones after. |
