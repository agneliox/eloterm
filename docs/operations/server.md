# Running the Eloterm server

The Eloterm server is one Node.js process with the account service (RFC 0005), the end-to-end encrypted sync store and
the session relay (RFC 0009), and the web client. It needs Node.js 24 or newer (for `node:sqlite`) and the project's
`node_modules`. It stores everything in one SQLite file. Synced data arrives already encrypted; the server cannot read
it ([RFC 0010](../rfcs/0010-security-and-privacy.md)).

## Run it on your own machine

Build the web client first (the server serves `dist/web.html` at `/web/`, and the landing page `server/site/index.html` at `/`):

```bash
npm run build
```

Start the server with the development sign-in, which lets you sign in by typing a name. Use it only on your own machine:

```bash
npm run server:dev
```

It listens on `http://127.0.0.1:8787`, the address the app uses by default. To use another server, change **Settings →
General → Eloterm service** (or set `ELOTERM_SERVER_URL` when starting the app).

## Settings

All settings come from the environment.

| Variable | Default | What it does |
| --- | --- | --- |
| `ELOTERM_SERVER_PORT` | `8787` | Port to listen on. |
| `ELOTERM_SERVER_HOST` | `127.0.0.1` | Address to listen on. Keep it local and put an HTTPS proxy in front. |
| `ELOTERM_SERVER_URL` | `http://<host>:<port>` | The public address people reach, for example `https://eloterm.example.com`. Sign-in providers send people back to `<this>/auth/callback/<provider>`. |
| `ELOTERM_SERVER_DB` | `./orbit-server.sqlite` | The database file. |
| `ELOTERM_DEV_PROVIDER` | off | `1` turns on the development sign-in. Never in production. |
| `ELOTERM_<PROVIDER>_CLIENT_ID`, `ELOTERM_<PROVIDER>_CLIENT_SECRET` | none | Turns on GITHUB, GOOGLE, MICROSOFT or GITLAB sign-in. See [sign-in providers](../integrations/sign-in-providers.md). |
| `ELOTERM_MICROSOFT_TENANT` | `common` | Microsoft tenant: `common`, `consumers`, `organizations` or a tenant id. |
| `ELOTERM_GITLAB_URL` | `https://gitlab.com` | A self-hosted GitLab. |
| `ELOTERM_GITHUB_EDITOR_CLIENTS`, `ELOTERM_MICROSOFT_EDITOR_CLIENTS` | VS Code's GitHub and Microsoft applications | Which applications' tokens count for sign-in from the editor (comma-separated client IDs, [RFC 0012](../rfcs/0012-eloterm-for-vs-code.md)). Empty turns that provider's sign-in from the editor off. It needs no client secret. |
| `ELOTERM_OIDC_ISSUER`, `ELOTERM_OIDC_CLIENT_ID`, `ELOTERM_OIDC_CLIENT_SECRET`, `ELOTERM_OIDC_NAME` | none | Turns on company sign-in through an OpenID Connect provider, shown under `ELOTERM_OIDC_NAME`. |
| `ELOTERM_APPLE_CLIENT_ID`, `ELOTERM_APPLE_TEAM_ID`, `ELOTERM_APPLE_KEY_ID`, `ELOTERM_APPLE_PRIVATE_KEY` | none | Turns on Sign in with Apple. |
| `ELOTERM_PASSKEYS` | on | `0` turns passkeys off. They are offered only when `ELOTERM_SERVER_URL` is https with a host name, or `localhost`. |
| `ELOTERM_AI_ANTHROPIC_KEY` | none | Turns on Eloterm AI: signed-in devices use AI through this server with this Anthropic key (RFC 0008). |
| `ELOTERM_AI_MODELS` | `claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5` | Models Eloterm AI offers. |
| `ELOTERM_AI_DAILY_REQUESTS` | `300` | Eloterm AI requests per account per day (UTC). |
| `ELOTERM_AI_UPSTREAM` | `https://api.anthropic.com` | Where Eloterm AI requests go (a proxy or a test fake). |

## Production

- Put it behind an HTTPS reverse proxy (Caddy, nginx) that also forwards WebSocket upgrades on `/relay`. Device tokens
  and the relay must never travel over plain HTTP outside the machine.
- Run it as its own system user with the database in a folder only that user can read; back up the SQLite file (with
  `sqlite3 orbit-server.sqlite ".backup backup.sqlite"` while it runs).
- Keep `ELOTERM_DEV_PROVIDER` unset.
- Health check: `GET /health` answers `{"ok":true}`.

Example Caddy site:

```text
eloterm.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

## Eloterm's test server

A test server runs at `https://terminal.nkuvu.com` (since 25 December 2026 as `orbit.nkuvu.com`, renamed 27 December 2026;
the old name still reaches it), and installed builds use it by default. It is for trying the relay and sync between real
devices. Sign-in is by passkey only; no OAuth app is registered and the development sign-in is off.

- It runs in the container from `deploy/server/` (Compose project `orbit`, folder `~/orbit-server`) on a VM shared
  with another service, whose Caddy also serves this address.
- That Caddy (container `geotrack-web-1`) serves Eloterm from a config loaded into it while running:
  `/config/with-eloterm.Caddyfile` in Caddy's config volume imports a copy of the other service's Caddyfile
  (`/config/geotrack.Caddyfile`) and adds the site `terminal.nkuvu.com, orbit.nkuvu.com`. It was loaded with
  `sudo docker exec geotrack-web-1 caddy reload --address 127.0.0.1:2019 --config /config/with-eloterm.Caddyfile --adapter caddyfile`.
- **Recreating that container drops Eloterm's site**, because it starts from the other service's own Caddyfile. After
  the other service is redeployed, copy its Caddyfile again (`cp /etc/caddy/Caddyfile /config/geotrack.Caddyfile`
  inside the container), validate, and run the reload above. The older `orbit/Caddyfile` and
  `docker-compose.override.yml` in its deploy folder are no longer used by its deploy.
- Passkeys belong to the address they were made on: one made on `orbit.nkuvu.com` does not work on
  `terminal.nkuvu.com`. Make a new one there; sign-in with a code is not affected.
- To update: build the web client, copy `server/`, `dist/` and `deploy/server/` into `~/orbit-server`, then run
  `sudo docker compose -p orbit up -d --build` in `~/orbit-server/deploy/server`.
- After an update, check the whole workflow against it with `npm run test:e2e -- https://terminal.nkuvu.com` (a throwaway
  account, deleted at the end; see the [development guide](../development/guide.md#4-checks)).

**Pairing a phone with a QR code** (the quickest way, RFC 0009): sign the computer in and turn on sharing (steps 1 to 3
below), then in the Account panel press **Pair a phone with a QR code** and scan it with the phone's camera. The phone
is signed in to your account and opens your terminals, with no passkey on the phone and no **Allow** step. The code
lasts five minutes and works once; show it only to your own phone. The phone then appears under **Signed-in devices**
and the approved devices, each with a way to remove it.

**Opening your terminal from another device** through this server, step by step:

1. In Eloterm, set **Settings → General → Eloterm service** to `https://terminal.nkuvu.com`. A host started before
   the relay existed must be restarted: the menu (≡ at the top of the rail) → **File → End All Sessions and Quit**, then start Eloterm again.
2. Open **Account** (the person in the rail) and sign in, either way:
   - **Sign in with Passkey**: the browser opens the passkey page. The first time, type a name and **Create an account
     with a passkey**; after that, **Sign in with a passkey**. The browser says *Signed in* and the app shows the account.
   - **Sign in with a code**: the app shows a code such as `BCDF-GHJK` and the address `https://terminal.nkuvu.com/device`.
     Open it on any device, enter the code, choose **Passkey** and sign in. The app continues on its own.
3. Turn on **Share running sessions through the Eloterm relay**. The panel says *Connected.* and shows this device's
   fingerprint.
4. On the other device, open `https://terminal.nkuvu.com/web/`, **Sign in with Passkey** (the same passkey, synced by the
   browser or password manager) and choose this machine. The page shows two fingerprints.
5. On the machine, a notification says a device asks to open your terminals, and the Account button shows a count.
   Check that the fingerprints match and press **Allow**. The browser opens the shared terminals; typing there runs on
   the machine. Private tabs are never shared.

**Notifications on the phone** (RFC 0009): open the machine in the web client, press the bell, turn notifications on and
send a test. On iPhone and iPad, first add the page to the Home Screen (**Share → Add to Home Screen**), open it from there
and sign in again: Safari allows notifications only to pages opened that way. The computer sends the notices itself, so it
needs to reach the phone's push service on port 443; the server needs no setting. The web client must come from a build
that includes `web-sw.js` and `web.webmanifest` (`npm run build` writes them into `dist/`), and be served over `https`.

## What is stored

Accounts (name, email from the provider), linked providers (provider and its user id), passkeys (public key and signature counter only), devices (name, times, a SHA-256
hash of the token), short-lived sign-in and pairing records, sync items as ciphertext with a version number, and with
Eloterm AI on, a count of AI requests per account per day (kept a week). Eloterm AI questions and answers pass through and
are never stored or logged.
Deleting an account deletes all of it.
