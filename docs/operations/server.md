# Running the Orbit server

The Orbit server is one Node.js process with the account service (RFC 0005), the end-to-end encrypted sync store and
the session relay (RFC 0009), and the web client. It needs Node.js 24 or newer (for `node:sqlite`) and the project's
`node_modules`. It stores everything in one SQLite file. Synced data arrives already encrypted; the server cannot read
it ([RFC 0010](../rfcs/0010-security-and-privacy.md)).

## Run it on your own machine

Build the web client first (the server serves `dist/web.html` at `/web/`):

```bash
npm run build
```

Start the server with the development sign-in, which lets you sign in by typing a name. Use it only on your own machine:

```bash
npm run server:dev
```

It listens on `http://127.0.0.1:8787`, the address the app uses by default. To use another server, change **Settings →
General → Orbit service** (or set `ORBIT_SERVER_URL` when starting the app).

## Settings

All settings come from the environment.

| Variable | Default | What it does |
| --- | --- | --- |
| `ORBIT_SERVER_PORT` | `8787` | Port to listen on. |
| `ORBIT_SERVER_HOST` | `127.0.0.1` | Address to listen on. Keep it local and put an HTTPS proxy in front. |
| `ORBIT_SERVER_URL` | `http://<host>:<port>` | The public address people reach, for example `https://orbit.example.com`. Sign-in providers send people back to `<this>/auth/callback/<provider>`. |
| `ORBIT_SERVER_DB` | `./orbit-server.sqlite` | The database file. |
| `ORBIT_DEV_PROVIDER` | off | `1` turns on the development sign-in. Never in production. |
| `ORBIT_<PROVIDER>_CLIENT_ID`, `ORBIT_<PROVIDER>_CLIENT_SECRET` | none | Turns on GITHUB, GOOGLE, MICROSOFT or GITLAB sign-in. See [sign-in providers](../integrations/sign-in-providers.md). |
| `ORBIT_MICROSOFT_TENANT` | `common` | Microsoft tenant: `common`, `consumers`, `organizations` or a tenant id. |
| `ORBIT_GITLAB_URL` | `https://gitlab.com` | A self-hosted GitLab. |

## Production

- Put it behind an HTTPS reverse proxy (Caddy, nginx) that also forwards WebSocket upgrades on `/relay`. Device tokens
  and the relay must never travel over plain HTTP outside the machine.
- Run it as its own system user with the database in a folder only that user can read; back up the SQLite file (with
  `sqlite3 orbit-server.sqlite ".backup backup.sqlite"` while it runs).
- Keep `ORBIT_DEV_PROVIDER` unset.
- Health check: `GET /health` answers `{"ok":true}`.

Example Caddy site:

```text
orbit.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

## What is stored

Accounts (name, email from the provider), linked providers (provider and its user id), devices (name, times, a SHA-256
hash of the token), short-lived sign-in and pairing records, and sync items as ciphertext with a version number.
Deleting an account deletes all of it.
