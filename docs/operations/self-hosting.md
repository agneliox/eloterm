# Self-hosting the Eloterm service

A team or company can run its own Eloterm server instead of using a shared one. The desktop app, the web client, sync and
live sessions work the same way. The server only ever holds ciphertext for synced data and live sessions
([RFC 0009](../rfcs/0009-sync-and-sessions-across-devices.md), [RFC 0010](../rfcs/0010-security-and-privacy.md)). Even so, run it like
any service that holds accounts.

This guide covers setting it up end to end. [Running the Eloterm server](server.md) lists every setting.

## What you need

- A Linux server with Node.js 24 or newer, or Docker (see [Run it in a container](#run-it-in-a-container)).
- A domain name, for example `eloterm.example.com`, pointing at the server.
- An HTTPS reverse proxy. The examples use Caddy, which gets certificates by itself.
- A way to sign in. Passkeys work with nothing registered, as soon as the server has an HTTPS address with a host name.
  For GitHub, Google, Microsoft, GitLab, Apple or a company OpenID Connect provider, register an app for your domain:
  see [sign-in providers](../integrations/sign-in-providers.md).

## 1. Install

As root, create a user for the service and a folder for its database:

```bash
useradd --system --home /var/lib/eloterm --create-home eloterm
```

Copy the project to `/opt/eloterm` and install it, then build the web client:

```bash
cd /opt/eloterm && npm ci && npm run build
```

`npm run build` writes `dist/`, which the server serves at `/web/`.

## 2. Configure

Put the settings in `/etc/eloterm/server.env`, readable only by root and the `eloterm` user (`chmod 640`):

```text
ELOTERM_SERVER_URL=https://eloterm.example.com
ELOTERM_SERVER_HOST=127.0.0.1
ELOTERM_SERVER_PORT=8787
ELOTERM_SERVER_DB=/var/lib/eloterm/eloterm-server.sqlite
ELOTERM_GITHUB_CLIENT_ID=...
ELOTERM_GITHUB_CLIENT_SECRET=...
```

When you register the sign-in app, set its callback to `https://eloterm.example.com/auth/callback/github`. Use the matching
provider name in the address for Google, Microsoft or GitLab. Never set `ELOTERM_DEV_PROVIDER` on a shared server.

To offer Eloterm AI to your people, add `ELOTERM_AI_ANTHROPIC_KEY` and, if you like, `ELOTERM_AI_DAILY_REQUESTS`. AI questions
pass through your server in the clear, so turn this on only if your people may send their questions there (RFC 0008).

## 3. Run it as a service

Create `/etc/systemd/system/eloterm.service`:

```text
[Unit]
Description=Eloterm service
After=network.target

[Service]
User=eloterm
EnvironmentFile=/etc/eloterm/server.env
WorkingDirectory=/opt/eloterm
ExecStart=/usr/bin/node server/index.cjs
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/eloterm

[Install]
WantedBy=multi-user.target
```

Then start it:

```bash
systemctl daemon-reload && systemctl enable --now eloterm
```

Check that it answers:

```bash
curl -s http://127.0.0.1:8787/health
```

## 4. Put HTTPS in front

Caddy forwards WebSocket upgrades on `/relay` by itself:

```text
eloterm.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

With nginx, pass `Upgrade` and `Connection` headers on `/relay`. Raise `proxy_read_timeout`, because live sessions stay
open for hours.

## 5. Point the apps at it

On each desktop, open **Settings → General → Eloterm service** and enter `https://eloterm.example.com`, then sign in from
the account panel. To set it for everyone, start the app with `ELOTERM_SERVER_URL=https://eloterm.example.com` (for example
in a launcher script you hand out). People reach the web client at `https://eloterm.example.com/web/`.

Sync keys never reach the server: each person turns sync on and keeps their own recovery key. If a person loses every
device and the recovery key, the server cannot get their data back.

## Run it in a container

`deploy/server/` holds a Dockerfile (Node.js 24, the server, its one dependency `ws`, and the web client) and a Compose
file that listens on `127.0.0.1:8787` only, with the database in a volume. Build the web client first, because the image
copies `dist/`:

```bash
npm run build
```

Write the settings next to the Compose file:

```bash
cp deploy/server/env.example deploy/server/.env
```

Set at least `ELOTERM_SERVER_URL` in it, then start the server:

```bash
docker compose -f deploy/server/compose.yml up -d --build
```

Put the HTTPS proxy from step 4 in front. If your proxy runs in Docker too, join the server to the proxy's network
instead of publishing a port (a `compose.override.yml` next to `compose.yml` is loaded by itself), and point the proxy at
`orbit:8787`. The health check (`/health`) is built into the image. To upgrade, run the same `up -d --build` again with
the new code; the database stays in the `orbitdata` volume.

## Backups and upgrades

- Back up the database while the server runs:

  ```bash
  sqlite3 /var/lib/eloterm/eloterm-server.sqlite ".backup /var/backups/eloterm.sqlite"
  ```

  A backup holds accounts, device token hashes and encrypted sync items. It contains no one's data in the clear, but
  keep it as private as the server itself.
- To upgrade, replace `/opt/eloterm` with the new version, run `npm ci && npm run build`, then
  `systemctl restart eloterm`. Live sessions reconnect by themselves; open terminals keep running on their own machines.
- Moving the server to a new address: move the database with it and update `ELOTERM_SERVER_URL` and the sign-in apps'
  callbacks. Device tokens stay valid; each app only needs the new address in **Settings → General → Eloterm service**.

## Removing people

Deleting an account from the app's account panel removes everything the server holds for it. To stop one device, use
**Signed-in devices → Sign out** from any other device of that person.
