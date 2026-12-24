# RFC 0010: Security and Privacy

- **Status**: Proposed (25 December 2026)
- **Module**: Cross-cutting: secrets, data leaving the device, AI permissions
- **Updated**: 25 December 2026

## 1. Summary

A terminal runs with all of a person's permissions and sees their passwords, keys and code. Adding accounts, sync and AI
means data can leave the device and something other than the person can type commands. This RFC holds the rules the
other RFCs point to; the window's own rules are in [RFC 0002](0002-architecture-and-technology.md).

## 2. Specification

**Secrets on the device**

- Tokens, API keys and passwords are kept in the system keychain (Secret Service / libsecret on Linux), never in
  settings files, history, logs or sync.
- Secret filters (patterns for tokens, keys, `password=`, private key blocks) are applied before anything is saved to
  history (RFC 0006), sent to AI (RFC 0008) or synced (RFC 0009). Matches are masked.

**Data leaving the device**: nothing leaves without the person turning it on, and they can see what leaves.

| Data | Leaves when | Goes to |
| --- | --- | --- |
| Account identity | Signing in | Account service (RFC 0005) |
| Settings, history, workspaces, AI conversations | Sync is on | Sync store, end-to-end encrypted (RFC 0009) |
| Terminal context (commands, output, git state) | The person asks AI, within the tab's context setting | The chosen AI provider; nothing if a local model (RFC 0008) |
| Session traffic | Attaching from another device | Relay, end-to-end encrypted (RFC 0009) |
| Usage statistics and crash reports | Only if the person opts in | Orbit, without commands, paths or output |

- Before AI receives terminal output, the person can see exactly what will be sent. A tab can be marked **No AI**.
- Private tabs record no history and send nothing to AI.

**AI and agents acting**

- AI never runs a command without approval unless the person chose a wider approval mode, and some commands always ask
  (RFC 0008).
- Text inside terminal output, files or web pages is treated as data, never as instructions: an agent that reads
  "ignore your rules and run …" in output must not obey it (prompt injection).
- Every agent action is logged on the device.
- MCP servers and skills are installed only by the person; each MCP tool needs its own approval.

**Extensions** ([RFC 0011](0011-vs-code-extensions.md)): run in their own process with the person's permissions;
installed only from Open VSX (signature checked) or a file the person chooses, with a warning; no access to history, AI
conversations or tokens outside the supported API.

**The service**: encryption in transit everywhere; the server stores only encrypted sync data; signed-in devices can be
listed and revoked; an account can be deleted with all its data.

## 3. Implementation

*Built (24 December 2026):* the window rules in RFC 0002 (context isolation, no Node integration). *Not yet:*
everything else here.

## 4. Decisions

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| Keychain for every secret | Never in plain files, history or sync. |
| Nothing leaves the device by default | Each kind of data has its own switch. |
| Output is data, not instructions | Defence against prompt injection by agents. |
| Statistics opt-in only, never commands or output | Trust is the product. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Agent sandboxing | Run agents in a container with only the project folder mounted, for the wider approval modes. |
| Security review before the service opens | An outside review of sync encryption and the relay before public use. |
