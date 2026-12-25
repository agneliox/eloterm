# RFC 0005: Accounts and Sign-in

- **Status**: Accepted; built (25 December 2026; providers tested with the development sign-in and a fake GitHub)
- **Module**: Accounts (sign-in, linked providers, account service)
- **Needs**: RFC 0010 (where tokens are kept)
- **Updated**: 25 December 2026 (built)

## 1. Summary

People can sign in to Orbit Terminal with an account they already have (GitHub, Google, Microsoft, later GitLab and
Apple). An account is what makes sync across devices ([RFC 0009](0009-sync-and-sessions-across-devices.md)), hosted AI
([RFC 0008](0008-ai-assistant-agents-and-mcp.md)) and code hosting features ([RFC 0007](0007-version-control.md))
possible. The terminal stays fully usable without one.

## 2. Specification

**Sign-in is optional.** A person who never signs in gets a complete local terminal: shells, tabs, history on this
device, git, AI with their own keys or a local model. Signing in only adds what needs a server.

**Providers**

| Provider | When | Why |
| --- | --- | --- |
| GitHub | Phase 1 | Most developers have one; the same link later gives repositories and pull requests (RFC 0007). |
| Google | Phase 1 | Widest personal account. |
| Microsoft (personal and work) | Phase 1 | Work accounts; Azure DevOps later. |
| GitLab | Phase 2 | Second code host (RFC 0007). |
| Apple | When there is an Apple build | Required by Apple's rules only on its platforms. |
| Company sign-in (OIDC, SAML) | Later | For teams; see open questions. |

**How sign-in works**

- OAuth 2.0 / OpenID Connect with PKCE, opened in the **system browser**, never in a web view inside the app (a web view
  could read the password). The browser returns to the app through a loopback address (`http://127.0.0.1:<port>`) or a
  registered `orbit://` link.
- Where no browser is at hand (a server over SSH), a **device code**: the terminal shows a short code and a link to open
  on any other device.
- One Orbit account can have **several linked providers**; a person can sign in with any of them and unlink all but
  one.
- The Orbit account has its own identifier. The provider only proves who the person is; access tokens for a provider
  (for example GitHub, to list pull requests) are asked for separately, with the smallest scopes, when a feature needs
  them.
- Signing out removes every token from this device. **Signed-in devices** lists the devices on the account, and any of
  them can be signed out remotely.

## 3. Implementation

*Built (25 December 2026):*

- **Account service** in the Orbit server (`npm run server`): GitHub, Google, Microsoft and GitLab, each turned on by
  its client ID and secret in the environment ([how to set them up](../integrations/sign-in-providers.md)); a
  **development sign-in** by name, only with `ORBIT_DEV_PROVIDER=1`. The service keeps accounts, linked providers and
  devices; device tokens only as hashes.
- **Sign-in from the app**: Account panel (the person icon in the rail) → *Sign in with …* opens the system browser; the
  service sends the person back to a one-time loopback address with a code the app trades, with its PKCE verifier, for
  a device token kept in the keychain. *Sign in with a code* shows a code to enter at `<server>/device` on any device.
- **Linked providers**: *Link …* adds another provider to the same account; *Unlink* is refused for the last one.
- **Signed-in devices**: listed with when each was last seen; *Sign out* on any of them; a device signed out elsewhere
  forgets its token at its next request. **Sign out** removes the token from this device; **Delete account** removes
  the account, its devices and all synced data from the server.
- The web client signs in the same way, returning to `<server>/web/` (RFC 0009).

*Not yet:* registered Orbit OAuth apps (nobody has signed in through a real provider yet); Apple; company sign-in;
passkeys; an `orbit://` link (the loopback address is used).

**Where the code lives**

- Server: `server/index.cjs` (routes), `server/providers.cjs` (providers), `server/db.cjs` (accounts, identities,
  devices, pending sign-ins).
- App: `electron/features/account.cjs`; window: `src/components/AccountPanel.tsx`.
- Tests: `tests/service.unit.test.cjs` (browser flow with PKCE, device code, linking, devices, sign-out, deletion, GitHub
  against a fake).

## 4. Decisions

| Decision | Detail |
|---|---|
| Sign-in optional (25 December 2026) | The local terminal never asks for an account. |
| System browser with PKCE; device code as fallback (25 December 2026) | Safe on desktop and over SSH. |
| Phase 1 providers: GitHub, Google, Microsoft (25 December 2026) | Covers most developers; GitLab added at the same time because the code is the same; Apple later. |
| Our own small account service, not a managed identity service (25 December 2026) | Answers the open question: one Node server with the sync store and relay, no outside dependency, and the data stays with us. A managed service can still sit behind it later. |
| The service brokers the providers (25 December 2026) | Provider secrets stay on the server; the app talks only to Orbit. The app does PKCE with the service, and the service does PKCE with providers that support it. |
| Loopback return address, only to this computer (25 December 2026) | The service sends codes back only to `127.0.0.1`/`localhost` or its own web client; the one-time code is useless without the app's verifier. |
| Device tokens stored as hashes (25 December 2026) | A copy of the server database cannot be used to act as a device. |
| A development sign-in behind a flag (25 December 2026) | Lets anyone run and test the whole service without registering OAuth apps; never on in production. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Email sign-in or passkeys for people without those providers | Passkeys, after phase 1. |
| Company sign-in and teams | Only when a team asks; would bring shared settings and admin controls. |
