# RFC 0005: Accounts and Sign-in

- **Status**: Proposed (25 December 2026)
- **Module**: Accounts (sign-in, linked providers, account service)
- **Needs**: RFC 0010 (where tokens are kept)
- **Updated**: 25 December 2026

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

*Not yet:* everything. Needs the account service (a server: the first part of the product that is not on the person's
machine; [RFC 0002](0002-architecture-and-technology.md)).

## 4. Decisions

*Proposed (25 December 2026):*

| Decision | Detail |
|---|---|
| Sign-in optional | The local terminal never asks for an account. |
| System browser with PKCE; device code as fallback | Safe on desktop and over SSH. |
| Phase 1 providers: GitHub, Google, Microsoft | Covers most developers; GitLab and Apple after. |

## 5. Open questions

| Topic | Proposal on the table |
|---|---|
| Build the account service or use a managed identity service | A managed service (for example Auth0, Clerk, Supabase Auth, Firebase Auth) is faster and handles the providers; building our own keeps the data with us. Decide with RFC 0009's server. |
| Email sign-in or passkeys for people without those providers | Passkeys, after phase 1. |
| Company sign-in and teams | Only when a team asks; would bring shared settings and admin controls. |
