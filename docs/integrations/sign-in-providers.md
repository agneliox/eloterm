# Sign-in providers

The Orbit server signs people in through GitHub, Google, Microsoft and GitLab (RFC 0005). For each one, register an
OAuth application with the provider and give the server its client ID and secret. A provider without both values is
simply not offered.

In every case the **callback (redirect) URL** is:

```text
<ORBIT_SERVER_URL>/auth/callback/<provider>
```

for example `https://orbit.example.com/auth/callback/github`. The server only learns who signed in (an id, a name and an
email); it does not keep the provider's token. Access to a person's repositories (RFC 0007) is asked for separately by
the app.

## GitHub

1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Homepage URL: your `ORBIT_SERVER_URL`. Authorization callback URL: `<ORBIT_SERVER_URL>/auth/callback/github`.
3. Copy the client ID, generate a client secret, and set `ORBIT_GITHUB_CLIENT_ID` and `ORBIT_GITHUB_CLIENT_SECRET`.

Scopes asked for: `read:user user:email`.

## Google

1. Google Cloud console → **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web
   application** (configure the consent screen first if asked).
2. Authorized redirect URI: `<ORBIT_SERVER_URL>/auth/callback/google`.
3. Set `ORBIT_GOOGLE_CLIENT_ID` and `ORBIT_GOOGLE_CLIENT_SECRET`.

Scopes: `openid email profile`, with PKCE.

## Microsoft (personal and work accounts)

1. Microsoft Entra admin center → **App registrations → New registration**. Supported account types: personal and work
   accounts, unless you want only one kind.
2. Redirect URI, platform **Web**: `<ORBIT_SERVER_URL>/auth/callback/microsoft`.
3. **Certificates & secrets → New client secret**. Set `ORBIT_MICROSOFT_CLIENT_ID` (the application id) and
   `ORBIT_MICROSOFT_CLIENT_SECRET`. To limit accounts, set `ORBIT_MICROSOFT_TENANT`.

Scopes: `openid email profile User.Read`, with PKCE.

## GitLab

1. GitLab → **Preferences → Applications** (or an instance-wide application on a self-hosted GitLab).
2. Redirect URI: `<ORBIT_SERVER_URL>/auth/callback/gitlab`; scope `read_user`; confidential.
3. Set `ORBIT_GITLAB_CLIENT_ID` and `ORBIT_GITLAB_CLIENT_SECRET`; for a self-hosted GitLab also `ORBIT_GITLAB_URL`.

## Check it

Restart the server; its first line lists the providers it offers. `GET /auth/providers` returns the same list, and the
app's Account panel shows a *Sign in with …* button for each.
