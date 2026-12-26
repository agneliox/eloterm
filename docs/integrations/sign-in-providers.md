# Sign-in providers

The Eloterm server signs people in through GitHub, Google, Microsoft, GitLab, Apple and a company's own OpenID Connect
provider, and with passkeys (RFC 0005). For each one, register an
OAuth application with the provider and give the server its client ID and secret. A provider without both values is
simply not offered.

In every case the **callback (redirect) URL** is:

```text
<ELOTERM_SERVER_URL>/auth/callback/<provider>
```

for example `https://eloterm.example.com/auth/callback/github`. The server only learns who signed in (an id, a name and an
email); it does not keep the provider's token. Access to a person's repositories (RFC 0007) is asked for separately by
the app.

## GitHub

1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Homepage URL: your `ELOTERM_SERVER_URL`. Authorization callback URL: `<ELOTERM_SERVER_URL>/auth/callback/github`.
3. Copy the client ID, generate a client secret, and set `ELOTERM_GITHUB_CLIENT_ID` and `ELOTERM_GITHUB_CLIENT_SECRET`.

Scopes asked for: `read:user user:email`.

## Google

1. Google Cloud console → **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web
   application** (configure the consent screen first if asked).
2. Authorized redirect URI: `<ELOTERM_SERVER_URL>/auth/callback/google`.
3. Set `ELOTERM_GOOGLE_CLIENT_ID` and `ELOTERM_GOOGLE_CLIENT_SECRET`.

Scopes: `openid email profile`, with PKCE.

## Microsoft (personal and work accounts)

1. Microsoft Entra admin center → **App registrations → New registration**. Supported account types: personal and work
   accounts, unless you want only one kind.
2. Redirect URI, platform **Web**: `<ELOTERM_SERVER_URL>/auth/callback/microsoft`.
3. **Certificates & secrets → New client secret**. Set `ELOTERM_MICROSOFT_CLIENT_ID` (the application id) and
   `ELOTERM_MICROSOFT_CLIENT_SECRET`. To limit accounts, set `ELOTERM_MICROSOFT_TENANT`.

Scopes: `openid email profile User.Read`, with PKCE.

## GitLab

1. GitLab → **Preferences → Applications** (or an instance-wide application on a self-hosted GitLab).
2. Redirect URI: `<ELOTERM_SERVER_URL>/auth/callback/gitlab`; scope `read_user`; confidential.
3. Set `ELOTERM_GITLAB_CLIENT_ID` and `ELOTERM_GITLAB_CLIENT_SECRET`; for a self-hosted GitLab also `ELOTERM_GITLAB_URL`.

## Company sign-in (OpenID Connect)

Works with any provider that publishes `/.well-known/openid-configuration`: Okta, Microsoft Entra ID, Keycloak,
Authentik, Google Workspace and others.

1. In the provider, create a **web** application (confidential client) with redirect URI
   `<ELOTERM_SERVER_URL>/auth/callback/oidc` and the scopes `openid email profile`.
2. Set `ELOTERM_OIDC_ISSUER` (the issuer URL, exactly as the discovery document gives it), `ELOTERM_OIDC_CLIENT_ID`,
   `ELOTERM_OIDC_CLIENT_SECRET`, and `ELOTERM_OIDC_NAME` (the name on the button, for example `Acme`).

PKCE is used; the ID token's issuer, audience and expiry are checked.

## Apple

1. Apple Developer → **Certificates, Identifiers & Profiles**: create a **Services ID** with Sign in with Apple turned
   on, domain your server's host name and return URL `<ELOTERM_SERVER_URL>/auth/callback/apple`.
2. **Keys → New key** with Sign in with Apple; download the `.p8` file once.
3. Set `ELOTERM_APPLE_CLIENT_ID` (the Services ID), `ELOTERM_APPLE_TEAM_ID`, `ELOTERM_APPLE_KEY_ID` and
   `ELOTERM_APPLE_PRIVATE_KEY` (the contents of the `.p8` file; line breaks may be written as `\n`).

Apple needs https and a real domain; it returns with a form post, and sends the person's name only the first time.

## Passkeys

Nothing to register. Passkeys are offered when `ELOTERM_SERVER_URL` is https with a host name (or `localhost` while
developing); an IP address cannot hold passkeys. A passkey is tied to that address: moving the server to a new
address means people add their passkeys again (they can sign in with another provider, or a device that is still
signed in can link a new one). `ELOTERM_PASSKEYS=0` turns them off.

## Check it

Restart the server; its first line lists the providers it offers. `GET /auth/providers` returns the same list, and the
app's Account panel shows a *Sign in with …* button for each.
