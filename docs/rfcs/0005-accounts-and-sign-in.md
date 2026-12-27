# RFC 0005: Accounts and Sign-in

- **Status**: Accepted; built (25 December 2026; providers tested with the development sign-in and local fakes of GitHub, an OpenID Connect provider and Apple)
- **Module**: Accounts (sign-in, linked providers, account service)
- **Needs**: RFC 0010 (where tokens are kept)
- **Updated**: 27 December 2026 (a development build uses the loopback address even when the installed app owns `eloterm://`)

## 1. Summary

People can sign in to Eloterm with an account they already have (GitHub, Google, Microsoft, GitLab, Apple or
their company's sign-in), or with a passkey. An account is what makes sync across devices ([RFC 0009](0009-sync-and-sessions-across-devices.md)), hosted AI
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
| Apple | Built 25 December 2026 | Many people have one; required by Apple's rules on its platforms. |
| Company sign-in (any OpenID Connect provider: Okta, Entra ID, Keycloak, Authentik…) | Built 25 December 2026 | A team signs in with the accounts it already manages. One provider per Eloterm server, named by the server (for example "Sign in with Acme"). SAML only if a team asks. |
| Passkey | Built 25 December 2026 | For people without any of the above, and for anyone who wants no password at all. |

**How sign-in works**

- OAuth 2.0 / OpenID Connect with PKCE, opened in the **system browser**, never in a web view inside the app (a web view
  could read the password). The browser returns to the app through a loopback address (`http://127.0.0.1:<port>`) or a
  registered `eloterm://` link.
- A **passkey** (WebAuthn) works in the browser at the Eloterm server's address: *Create an account with a passkey* (with
  a name) or *Sign in with a passkey*; signed in, *Link Passkey* adds one, and several passkeys count as one way to sign
  in. The server keeps only the public key and a signature counter, checks a signature over a fresh challenge each time,
  and refuses an answer made for another address or with a counter that went back. Passkeys need the server to have a
  name (not an IP address) and https, or `localhost` while developing.
- An installed app registers the `eloterm://` scheme and is sent back to `eloterm://auth/callback`; a development build, or
  a system where the scheme is not registered, uses the loopback address. Either way the one-time code is useless
  without the app's PKCE verifier.
- Where no browser is at hand (a server over SSH), a **device code**: the terminal shows a short code and a link to open
  on any other device. The app also shows the link as a **QR code** with the code filled in, so a phone can finish it.
- A signed-in device can **add another device by QR code** (a **device link**): it asks the service for a one-time
  code, which lasts five minutes and works once, and shows it in a QR code; the device that scans it trades the code for
  a device token of its own on the same account, with no provider or passkey. It appears in **Signed-in devices** like
  any other and is signed out the same way. Only a signed-in device can ask for a link, and it can cancel it. The pairing
  QR code of RFC 0009 uses it to bring a phone in.
- One Eloterm account can have **several linked providers**; a person can sign in with any of them and unlink all but
  one.
- The Eloterm account has its own identifier. The provider only proves who the person is; access tokens for a provider
  (for example GitHub, to list pull requests) are asked for separately, with the smallest scopes, when a feature needs
  them.
- Signing out removes every token from this device. **Signed-in devices** lists the devices on the account, and any of
  them can be signed out remotely.

## 3. Implementation

*Built (25 December 2026):*

- **Account service** in the Eloterm server (`npm run server`): GitHub, Google, Microsoft and GitLab, each turned on by
  its client ID and secret in the environment ([how to set them up](../integrations/sign-in-providers.md)); a
  **development sign-in** by name, only with `ELOTERM_DEV_PROVIDER=1`. The service keeps accounts, linked providers and
  devices; device tokens only as hashes.
- **Sign-in from the app**: Account panel (the person icon in the rail) → *Sign in with …* opens the system browser; the
  service sends the person back to a one-time loopback address with a code the app trades, with its PKCE verifier, for
  a device token kept in the keychain. *Sign in with a code* shows a code to enter at `<server>/device` on any device.
- **Linked providers**: *Link …* adds another provider to the same account; *Unlink* is refused for the last one.
- **Signed-in devices**: listed with when each was last seen; *Sign out* on any of them; a device signed out elsewhere
  forgets its token at its next request. **Sign out** removes the token from this device; **Delete account** removes
  the account, its devices and all synced data from the server.
- The web client signs in the same way, returning to `<server>/web/` (RFC 0009).

*Built (25 December 2026), later the same day:*

- **Company sign-in**: any OpenID Connect provider through its discovery document, with PKCE; the ID token's issuer,
  audience and expiry are checked, and the subject is stored with the issuer so another provider can never sign in as
  the same person. Turned on by `ELOTERM_OIDC_ISSUER`, `ELOTERM_OIDC_CLIENT_ID`, `ELOTERM_OIDC_CLIENT_SECRET` and
  `ELOTERM_OIDC_NAME`.
- **Apple**: a client secret signed for each sign-in with the team's key (ES256), the form-post return Apple uses, and
  the name Apple sends only the first time.
- **Passkeys**: the passkey page on the server (its only page with a script, loaded from the server itself), ES256,
  EdDSA and RS256 keys. The page remembers which passkeys it made in that browser and names them when signing in, for
  browsers that cannot list passkeys themselves.
- **`eloterm://` link**: registered by installed builds (`protocols` in the packaging settings), which also keep a single
  window so the link reaches the running app. A copy waits for the link only if it takes links itself (`takesLinks` and `linksReachApp` in
  `electron/features/account.cjs`, used by `electron/main.cjs` too).
- Checked by `tests/signin.unit.test.cjs`: company sign-in and Apple against local fakes (PKCE, the signed client
  secret, the form post, ID token checks); passkeys with a software authenticator (create, sign in on another device,
  add a second, refuse another site, a counter that goes back, a forged signature); the `eloterm://` return. The passkey
  page also ran in real Chromium with its virtual authenticator (create, then sign in).

*Fixed (25 December 2026):* the `/device` page offered only OAuth providers, so on a server with passkeys only (the
test server) a code could not be finished. It now lists every way the server signs in, passkeys included, and says so
when there is none. Found by `tests/web.e2e.cjs`, which signs in the real desktop app both ways (passkey, and a code
entered on `/device` with the passkey) with a real browser and a virtual authenticator; `tests/signin.unit.test.cjs`
also signs a terminal in with a code and a passkey.

*Built (25 December 2026):* device links: `POST /auth/device-link` (signed in) gives a 192-bit code for five minutes,
`POST /auth/device-link/redeem` trades it once for a device token, `POST /auth/device-link/cancel` drops it. The code
sign-in box shows its link as a QR code (`src/components/QrCode.tsx`, drawn from `qrcode-generator`). Checked by
`tests/service.unit.test.cjs` (a link needs a signed-in device, joins the same account, works once, can be cancelled)
and `tests/web.e2e.cjs` (the sign-in QR code holds the `/device` address with the code).

*Built (26 December 2026):* sign-in from VS Code with the account it already has (RFC 0012). `POST /auth/editor` takes
GitHub's access token or Microsoft's ID token from VS Code and makes a device. GitHub's token counts only when GitHub
says it belongs to VS Code's application (`X-OAuth-Client-Id`); Microsoft's ID token must be signed with one of
Microsoft's published keys, be for VS Code's application, come from the tenant it names and be current. Microsoft gives
each application a different `sub`, so the person is found by tenant and object ID (`oid:<tid>:<oid>`), which the usual
Microsoft sign-in now records too: both ways reach one account. Checked by `tests/vscode.unit.test.cjs` against fake
GitHub and Microsoft servers (another application's token, a wrong audience, a bad signature, an expired token, another
issuer are refused).

*Not yet:* registered Eloterm OAuth apps (nobody has signed in through a real provider yet); SAML; sign-in from VS Code
tried against the real GitHub and Microsoft.

**Where the code lives**

- Server: `server/index.cjs` (routes, the passkey page), `server/providers.cjs` (providers, company sign-in, Apple, sign-in from VS Code),
  `server/passkeys.cjs` (WebAuthn checks), `server/db.cjs` (accounts, identities, devices, passkeys, pending sign-ins).
- App: `electron/features/account.cjs` (loopback and `eloterm://` returns), the link handling in `electron/main.cjs`; window: `src/components/AccountPanel.tsx`.
- Tests: `tests/service.unit.test.cjs` (browser flow with PKCE, device code, linking, devices, sign-out, deletion, GitHub
  against a fake), `tests/signin.unit.test.cjs`, and `tests/web.e2e.cjs` (`npm run test:e2e`: the real app and a real
  browser, passkey and code).

## 4. Decisions

| Decision | Detail |
|---|---|
| Sign-in optional (25 December 2026) | The local terminal never asks for an account. |
| System browser with PKCE; device code as fallback (25 December 2026) | Safe on desktop and over SSH. |
| Phase 1 providers: GitHub, Google, Microsoft (25 December 2026) | Covers most developers; GitLab added at the same time because the code is the same; Apple later. |
| Our own small account service, not a managed identity service (25 December 2026) | Answers the open question: one Node server with the sync store and relay, no outside dependency, and the data stays with us. A managed service can still sit behind it later. |
| The service brokers the providers (25 December 2026) | Provider secrets stay on the server; the app talks only to Eloterm. The app does PKCE with the service, and the service does PKCE with providers that support it. |
| Loopback return address, only to this computer (25 December 2026) | The service sends codes back only to `127.0.0.1`/`localhost` or its own web client; the one-time code is useless without the app's verifier. |
| Device tokens stored as hashes (25 December 2026) | A copy of the server database cannot be used to act as a device. |
| A development sign-in behind a flag (25 December 2026) | Lets anyone run and test the whole service without registering OAuth apps; never on in production. |
| Passkeys on the server's own page (25 December 2026) | Answers the open question. A passkey belongs to an address, so it is made at the Eloterm server, in the system browser, like the other providers; email sign-in is not needed. Only "none" attestation: Eloterm does not need to know the make of authenticator. |
| Company sign-in through standard OpenID Connect, one provider per server (25 December 2026) | Answers the open question for sign-in. Every common identity product speaks it; teams that need their own provider run their own server ([self-hosting](../operations/self-hosting.md)). Shared settings and admin controls stay open. |
| The default service is `https://terminal.nkuvu.com` (27 December 2026) | Installed builds pointed at `http://localhost:8787`, where nothing answers, so the Account panel showed an error. The test server was renamed from `orbit.nkuvu.com` to match the product; the old name still reaches it. Saved settings holding the old name, or the local address in an installed build, move to the new one on start; an address the person typed is kept. A development copy keeps a saved local address. |
| ID tokens from the token endpoint are trusted over TLS (25 December 2026) | OpenID Connect allows it when the token comes straight from the provider with the client's own credentials; issuer, audience and expiry are still checked. |
| `eloterm://` only for installed builds (25 December 2026) | Registering the scheme needs a single window, which would stop test and second development windows; the loopback address stays the fallback everywhere. |
| A signed-in device can add another by QR code (25 December 2026) | A phone is the device people most want to add and the hardest to sign in on (a passkey made on a computer is often not on the phone). The device that is already in vouches for the new one with a code that lasts five minutes and works once, shown only when the person asks; the new device gets its own token, so it can be signed out alone. Whoever photographs the code in those minutes could use it, which the panel says. |
| Sign-in with the account VS Code already has, only through VS Code's own applications (26 December 2026) | Asking someone in VS Code to sign in again with GitHub is a step too many (RFC 0012). A token alone proves little: any application the person allowed holds one. So the service accepts only what VS Code's applications were given, which VS Code hands to an extension only after the person allows it. Operators can change the list or turn it off (`ELOTERM_GITHUB_EDITOR_CLIENTS`, `ELOTERM_MICROSOFT_EDITOR_CLIENTS`). |
| Microsoft accounts are matched by tenant and object ID too (26 December 2026) | Microsoft's `sub` differs for each application, so VS Code's sign-in and Eloterm's own would make two accounts; the object ID is the same in every application of a tenant. |
| The code page offers every way the server signs in (25 December 2026) | A device code is finished in the browser like any sign-in, so `/device` lists the same choices as the app, passkeys included; before, a server with passkeys only showed no button and a code could never be finished. |
| A development build never waits for `eloterm://` (27 December 2026) | It shares the installed app's desktop name, so with the app installed the system called it the link's handler, and it waited for a link that went to the installed app; the end-to-end check stopped at passkey sign-up. Only a copy that takes links (installed, or `ELOTERM_PROTOCOL=1`) and is the handler uses the link. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Teams | Shared settings and admin controls for a company's accounts, only when a team asks. |
