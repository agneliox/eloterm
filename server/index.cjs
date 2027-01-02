// The Eloterm service (RFC 0005, RFC 0009): one small Node server with
//   - the account service: sign-in through GitHub, Google, Microsoft or GitLab (system browser + PKCE + loopback, or a
//     device code), linked providers, signed-in devices, sign-out, account deletion;
//   - the sync store: end-to-end encrypted items (the server cannot read them) and pairing blobs for new devices;
//   - the relay: WebSocket connections between an Eloterm host and another device; it forwards encrypted frames only;
//   - the web client, served from dist/ at /web/.
//
// Run with `npm run server`. Settings come from the environment (see docs/operations/server.md).
// The server was called the Orbit server until 26 December 2026 (RFC 0001): ORBIT_* settings stand in for unset
// ELOTERM_* ones, so a server set up before the rename keeps its configuration.
for (const [key, value] of Object.entries(process.env)) {
  if (key.startsWith('ORBIT_') && process.env[`ELOTERM_${key.slice(6)}`] === undefined) process.env[`ELOTERM_${key.slice(6)}`] = value
}
const http = require('node:http')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { WebSocketServer } = require('ws')
const { Store, hash } = require('./db.cjs')
const providers = require('./providers.cjs')
const passkeys = require('./passkeys.cjs')
const elotermAi = require('./ai.cjs')

const MINUTE = 60 * 1000
const MAX_BODY = 8 * 1024 * 1024

const b64url = (buf) => Buffer.from(buf).toString('base64url')
const s256 = (verifier) => b64url(crypto.createHash('sha256').update(verifier).digest())
const random = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url')

function userCode() {
  const letters = 'BCDFGHJKLMNPQRSTVWXZ' // no vowels, so codes never spell words
  let code = ''
  for (let i = 0; i < 8; i++) code += letters[crypto.randomInt(letters.length)]
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// The passkey page's script: asks the browser for a passkey and sends the answer back (RFC 0005).
const PASSKEY_SCRIPT = `'use strict'
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '')
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0))
const box = document.getElementById('passkey')
const post = async (path, body) => {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const out = await r.json()
  if (!r.ok) throw new Error(out.error || 'Something went wrong.')
  return out
}
async function go(mode) {
  const message = document.getElementById('message')
  message.textContent = ''
  try {
    if (!window.PublicKeyCredential) throw new Error('This browser does not support passkeys.')
    const state = box.dataset.state
    // passkeys made in this browser are named when signing in, for browsers that cannot list them on their own
    const known = JSON.parse(localStorage.getItem('orbit.passkeys') || '[]')
    const options = await post('/auth/passkey/options', { state, mode, name: document.getElementById('name').value, known })
    if (options.allowCredentials) options.allowCredentials = options.allowCredentials.map((c) => ({ ...c, id: bytes(c.id) }))
    options.challenge = bytes(options.challenge)
    let credential
    if (mode === 'create') {
      options.user.id = bytes(options.user.id)
      credential = await navigator.credentials.create({ publicKey: options })
    } else {
      credential = await navigator.credentials.get({ publicKey: options })
    }
    const r = credential.response
    const answer = { id: credential.id, rawId: b64u(credential.rawId), type: credential.type, response: { clientDataJSON: b64u(r.clientDataJSON) } }
    if (mode === 'create') answer.response.attestationObject = b64u(r.attestationObject)
    else Object.assign(answer.response, { authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature), userHandle: r.userHandle ? b64u(r.userHandle) : null })
    const done = await post('/auth/passkey/verify', { state, mode, credential: answer })
    if (mode === 'create') localStorage.setItem('orbit.passkeys', JSON.stringify([...new Set([answer.rawId, ...known])].slice(0, 10)))
    location.href = done.next
  } catch (error) {
    message.textContent = error.name === 'NotAllowedError' ? 'Cancelled or timed out. Try again.' : error.message
  }
}
document.getElementById('create').addEventListener('click', () => go('create'))
document.getElementById('signin')?.addEventListener('click', () => go('get'))
`

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · Eloterm</title><style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{max-width:420px;margin:12vh auto;padding:0 20px;line-height:1.5}
h1{font-size:22px}input,button{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid #8888}button{cursor:pointer;margin:4px 4px 4px 0}
input{width:100%;box-sizing:border-box;text-transform:uppercase;letter-spacing:2px}p.note{opacity:.7;font-size:14px}</style></head>
<body><h1>${escapeHtml(title)}</h1>${body}</body></html>`
}

class ElotermServer {
  constructor({ dbFile = process.env.ELOTERM_SERVER_DB || path.join(process.cwd(), 'orbit-server.sqlite'), publicUrl = process.env.ELOTERM_SERVER_URL, webDir } = {}) {
    this.store = new Store(dbFile)
    this.publicUrl = publicUrl || null
    this.webDir = webDir || path.join(__dirname, '..', 'dist')
    this.hosts = new Map() // deviceId -> { ws, accountId, name }
    this.channels = new Map() // channelId -> { host, viewer }
    this.server = http.createServer((req, res) => this.route(req, res).catch((error) => this.fail(res, error)))
    this.wss = new WebSocketServer({ server: this.server, path: '/relay', maxPayload: 4 * 1024 * 1024 })
    this.wss.on('connection', (ws) => this.relay(ws))
  }

  listen(port = Number(process.env.ELOTERM_SERVER_PORT) || 8787, host = process.env.ELOTERM_SERVER_HOST || '127.0.0.1') {
    return new Promise((resolve) => {
      this.server.listen(port, host, () => {
        const address = this.server.address()
        if (!this.publicUrl) this.publicUrl = `http://${host}:${address.port}`
        resolve(address.port)
      })
    })
  }

  close() {
    for (const client of this.wss.clients) client.terminate()
    this.wss.close()
    this.server.close()
    this.store.close()
  }

  // ---- helpers ----
  json(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  html(res, status, body, { script = false } = {}) {
    // pages carry no script, except the passkey page, which loads only its own file from this server
    const csp = `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${script ? "; script-src 'self'; connect-src 'self'" : ''}`
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': csp })
    res.end(body)
  }

  // Passkeys need a name, not an IP address, and a secure page: https, or localhost while developing (RFC 0005).
  passkeysOffered() {
    if (process.env.ELOTERM_PASSKEYS === '0' || !this.publicUrl) return false
    const u = new URL(this.publicUrl)
    if (/^[\d.]+$/.test(u.hostname) || u.hostname.startsWith('[')) return false
    return u.protocol === 'https:' || u.hostname === 'localhost'
  }

  offeredProviders() {
    return [...providers.configured(), ...(this.passkeysOffered() ? [{ id: 'passkey', name: 'Passkey' }] : [])]
  }

  redirect(res, url) {
    res.writeHead(302, { location: url, 'cache-control': 'no-store' })
    res.end()
  }

  fail(res, error) {
    if (res.headersSent) return res.end()
    const status = error.status || 400
    this.json(res, status, { error: error.message || 'Something went wrong.' })
  }

  async body(req) {
    let size = 0
    const chunks = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY) throw Object.assign(new Error('The request is too large.'), { status: 413 })
      chunks.push(chunk)
    }
    const text = Buffer.concat(chunks).toString('utf8')
    if (!text) return {}
    if ((req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text))
    try {
      return JSON.parse(text)
    } catch {
      throw new Error('The request body is not JSON.')
    }
  }

  device(req) {
    const header = req.headers.authorization || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : null
    const device = this.store.deviceByToken(token)
    if (!device) throw Object.assign(new Error('Sign in again: this device is not signed in.'), { status: 401 })
    return device
  }

  // A redirect back to the app must be a loopback address on this machine, or the web client on this server.
  allowedRedirect(uri) {
    let url
    try {
      url = new URL(uri)
    } catch {
      return false
    }
    if (url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === 'localhost')) return true
    // the installed app's own link (RFC 0005); another program could claim it too, so the code still needs the app's PKCE verifier
    if (url.href === 'eloterm://auth/callback') return true
    return url.origin === new URL(this.publicUrl).origin && url.pathname.startsWith('/web/')
  }

  // ---- routes ----
  async route(req, res) {
    const url = new URL(req.url, this.publicUrl)
    const p = url.pathname
    const q = url.searchParams
    const method = req.method

    if (method === 'GET' && p === '/health') return this.json(res, 200, { ok: true })
    if (method === 'GET' && p === '/auth/providers') return this.json(res, 200, this.offeredProviders())
    if (method === 'GET' && p === '/auth/signed-in') return this.html(res, 200, page('Signed in', '<p>You are signed in. Go back to the terminal; it continues on its own.</p>'))
    if (method === 'GET' && p === '/auth/passkey.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(PASSKEY_SCRIPT)
    }
    if (method === 'POST' && (p === '/auth/passkey/options' || p === '/auth/passkey/verify')) return this.passkeyStep(req, res, p.endsWith('options'))

    // sign-in, started by the app in the system browser
    if (method === 'GET' && p === '/auth/start') {
      const provider = q.get('provider')
      if (!this.offeredProviders().some((x) => x.id === provider)) throw new Error('This sign-in provider is not available on this server.')
      const data = { provider, appState: q.get('state') || '', challenge: q.get('code_challenge'), redirectUri: q.get('redirect_uri') }
      const deviceCode = q.get('device_code')
      if (deviceCode) {
        if (!this.store.getPending(deviceCode, 'devicecode')) throw new Error('This code has expired. Start again in the terminal.')
        data.deviceCode = deviceCode
      } else {
        if (!data.challenge || !/^[A-Za-z0-9_-]{43}$/.test(data.challenge)) throw new Error('A PKCE code challenge (S256) is required.')
        if (!this.allowedRedirect(data.redirectUri)) throw new Error('The return address must be on this computer.')
      }
      const ticket = q.get('link')
      if (ticket) {
        const link = this.store.takePending(ticket, 'link')
        if (!link) throw new Error('The link request has expired. Try again from the app.')
        data.linkTo = link.accountId
      }
      const state = random()
      data.verifier = random()
      this.store.putPending(state, 'signin', data, 15 * MINUTE)
      if (provider === 'passkey') {
        const linking = Boolean(data.linkTo)
        return this.html(res, 200, page(linking ? 'Add a passkey' : 'Sign in with a passkey', `<div data-state="${escapeHtml(state)}" id="passkey">
${linking ? '' : '<p><button id="signin">Sign in with a passkey</button></p><p class="note">New to Eloterm? Make an account that signs in with a passkey: no password.</p>'}
<p><input id="name" placeholder="${linking ? 'A name for this passkey (optional)' : 'Your name'}" style="text-transform:none;letter-spacing:0"></p>
<p><button id="create">${linking ? 'Add a passkey' : 'Create an account with a passkey'}</button></p>
<p id="message" role="alert"></p></div><script src="/auth/passkey.js"></script>`), { script: true })
      }
      if (provider === 'dev') {
        return this.html(res, 200, page('Development sign-in', `<p class="note">For development only. Anyone can sign in as any name.</p>
<form method="post" action="/auth/dev"><input type="hidden" name="state" value="${escapeHtml(state)}"><p><input name="name" placeholder="Your name" required style="text-transform:none;letter-spacing:0"></p><button>Sign in</button></form>`))
      }
      return this.redirect(res, await providers.authorizeUrl(provider, { state, redirectUri: `${this.publicUrl}/auth/callback/${provider}`, challenge: s256(data.verifier) }))
    }

    if (method === 'POST' && p === '/auth/dev') {
      if (!providers.isConfigured('dev')) throw new Error('Development sign-in is off.')
      const form = await this.body(req)
      const pending = this.store.takePending(String(form.state), 'signin')
      if (!pending || pending.provider !== 'dev') throw new Error('The sign-in has expired. Start again.')
      const name = String(form.name || '').trim().slice(0, 60)
      if (!name) throw new Error('Enter a name.')
      return this.complete(res, pending, { provider: 'dev', subject: name.toLowerCase(), name, email: null })
    }

    const callback = /^\/auth\/callback\/([a-z]+)$/.exec(p)
    // most providers come back with a GET; Apple posts a form (response_mode=form_post)
    if ((method === 'GET' || (method === 'POST' && providers.DEFINITIONS[callback?.[1]]?.formPost)) && callback) {
      const back = method === 'POST' ? await this.body(req) : Object.fromEntries(q)
      const pending = this.store.takePending(String(back.state || ''), 'signin')
      if (!pending || pending.provider !== callback[1]) throw new Error('The sign-in has expired. Start again.')
      if (back.error) return this.html(res, 400, page('Sign-in cancelled', '<p>You can close this page and try again from the terminal.</p>'))
      const identity = await providers.finish(callback[1], { code: String(back.code || ''), redirectUri: `${this.publicUrl}/auth/callback/${callback[1]}`, verifier: pending.verifier, extra: { user: back.user } })
      return this.complete(res, pending, identity)
    }

    // the app trades the one-time code (with its PKCE verifier) for a device token
    if (method === 'POST' && p === '/auth/token') {
      const input = await this.body(req)
      const code = this.store.takePending(String(input.code || ''), 'code')
      if (!code) throw new Error('The sign-in code is not valid or has expired.')
      if (s256(String(input.code_verifier || '')) !== code.challenge) throw new Error('The sign-in could not be verified.')
      if (code.link) {
        const device = this.device(req)
        if (device.accountId !== code.accountId) throw new Error('The link belongs to another account.')
        return this.json(res, 200, { account: this.store.account(code.accountId), deviceId: device.id })
      }
      const created = this.store.createDevice(code.accountId, input.device_name)
      return this.json(res, 200, { token: created.token, deviceId: created.id, account: this.store.account(code.accountId) })
    }

    // device code sign-in for terminals without a browser
    if (method === 'POST' && p === '/auth/device') {
      const input = await this.body(req)
      const deviceCode = random()
      const code = userCode()
      this.store.putPending(deviceCode, 'devicecode', { userCode: code, deviceName: String(input.device_name || 'Device'), accountId: null }, 15 * MINUTE)
      this.store.putPending(code, 'usercode', { deviceCode }, 15 * MINUTE)
      return this.json(res, 200, { device_code: deviceCode, user_code: code, verification_uri: `${this.publicUrl}/device`, interval: 2, expires_in: 900 })
    }

    if (method === 'GET' && p === '/device') {
      // every way this server signs in, passkeys included: a server with passkeys only must still finish a code (RFC 0005)
      const list = this.offeredProviders()
      return this.html(res, 200, page('Sign in a terminal', `<p>Enter the code shown in the terminal, then choose how to sign in.</p>
<form method="get" action="/device/start"><p><input name="user_code" placeholder="XXXX-XXXX" required autocomplete="off" value="${escapeHtml(q.get('code') || '')}"></p>
${list.length ? list.map((x) => `<button name="provider" value="${escapeHtml(x.id)}">${escapeHtml(x.name)}</button>`).join('') : '<p class="note">This server offers no way to sign in.</p>'}</form>`))
    }

    if (method === 'GET' && p === '/device/start') {
      const entered = String(q.get('user_code') || '').toUpperCase().replace(/[^A-Z]/g, '')
      const lookup = this.store.getPending(`${entered.slice(0, 4)}-${entered.slice(4)}`, 'usercode')
      if (!lookup) return this.html(res, 400, page('Code not found', '<p>That code is not valid or has expired. <a href="/device">Try again</a>.</p>'))
      return this.redirect(res, `/auth/start?${new URLSearchParams({ provider: q.get('provider') || '', device_code: lookup.deviceCode })}`)
    }

    if (method === 'POST' && p === '/auth/device/token') {
      const input = await this.body(req)
      const pending = this.store.getPending(String(input.device_code || ''), 'devicecode')
      if (!pending) return this.json(res, 400, { error: 'expired_token' })
      if (!pending.accountId) return this.json(res, 428, { error: 'authorization_pending' })
      this.store.takePending(String(input.device_code), 'devicecode')
      this.store.takePending(pending.userCode, 'usercode')
      const created = this.store.createDevice(pending.accountId, pending.deviceName)
      return this.json(res, 200, { token: created.token, deviceId: created.id, account: this.store.account(pending.accountId) })
    }

    // A device link (RFC 0005): a signed-in device asks for a one-time code, shows it as a QR code, and the device that
    // scans it trades it here for a token of its own. Five minutes, one use; the code is long enough not to be guessed.
    if (method === 'POST' && p === '/auth/device-link/redeem') {
      const input = await this.body(req)
      const link = this.store.takePending(String(input.code || ''), 'devicelink')
      if (!link) throw new Error('This QR code has expired or was already used. Show a new one on your computer.')
      const created = this.store.createDevice(link.accountId, input.device_name)
      return this.json(res, 200, { token: created.token, deviceId: created.id, account: this.store.account(link.accountId) })
    }

    // Sign-in with the GitHub or Microsoft account VS Code already has (RFC 0012): the editor sends what VS Code's own
    // application was given, and the service checks it was VS Code's (server/providers.cjs) before making a device.
    if (method === 'POST' && p === '/auth/editor') {
      const input = await this.body(req)
      const identity = await providers.fromEditor(String(input.provider || ''), String(input.token || ''))
      const accountId = this.store.signInIdentity(identity)
      const created = this.store.createDevice(accountId, input.device_name)
      return this.json(res, 200, { token: created.token, deviceId: created.id, account: this.store.account(accountId) })
    }

    // ---- signed-in routes ----
    if (p === '/auth/device-link' && method === 'POST') {
      const device = this.device(req)
      const code = random(24) // 192 bits: never guessed in five minutes, and short enough for a QR code a phone reads easily
      this.store.putPending(code, 'devicelink', { accountId: device.accountId, by: device.id }, 5 * MINUTE)
      return this.json(res, 200, { code, expires_in: 300 })
    }
    if (p === '/auth/device-link/cancel' && method === 'POST') {
      const device = this.device(req)
      const input = await this.body(req)
      const link = this.store.getPending(String(input.code || ''), 'devicelink')
      if (link && link.accountId === device.accountId) this.store.takePending(String(input.code), 'devicelink')
      return this.json(res, 200, { ok: true })
    }
    if (p === '/account' && method === 'GET') {
      const device = this.device(req)
      return this.json(res, 200, { account: this.store.account(device.accountId), deviceId: device.id })
    }
    if (p === '/account' && method === 'DELETE') {
      const device = this.device(req)
      this.dropHosts(device.accountId)
      this.store.deleteAccount(device.accountId)
      return this.json(res, 200, { ok: true })
    }
    if (p === '/account/link' && method === 'POST') {
      const device = this.device(req)
      const ticket = random()
      this.store.putPending(ticket, 'link', { accountId: device.accountId }, 10 * MINUTE)
      return this.json(res, 200, { ticket })
    }
    const unlink = /^\/account\/providers\/([a-z]+)$/.exec(p)
    if (unlink && method === 'DELETE') {
      const device = this.device(req)
      this.store.unlink(device.accountId, unlink[1])
      return this.json(res, 200, { account: this.store.account(device.accountId) })
    }
    if (p === '/devices' && method === 'GET') {
      const device = this.device(req)
      return this.json(res, 200, this.store.devices(device.accountId).map((d) => ({ ...d, current: d.id === device.id, online: this.hosts.has(d.id) })))
    }
    const revoke = /^\/devices\/([A-Za-z0-9-]+)$/.exec(p)
    if (revoke && method === 'DELETE') {
      const device = this.device(req)
      const ok = this.store.revokeDevice(device.accountId, revoke[1])
      this.dropHost(revoke[1])
      return this.json(res, ok ? 200 : 404, { ok })
    }
    if (p === '/auth/signout' && method === 'POST') {
      const device = this.device(req)
      this.store.revokeDevice(device.accountId, device.id)
      this.dropHost(device.id)
      return this.json(res, 200, { ok: true })
    }
    if (p === '/hosts' && method === 'GET') {
      const device = this.device(req)
      return this.json(res, 200, [...this.hosts.entries()].filter(([, h]) => h.accountId === device.accountId).map(([id, h]) => ({ id, name: h.name })))
    }

    // sync store (RFC 0009): encrypted blobs only
    if (p === '/sync' && method === 'GET') {
      const device = this.device(req)
      return this.json(res, 200, this.store.pullItems(device.accountId, q.get('since')))
    }
    if (p === '/sync' && method === 'POST') {
      const device = this.device(req)
      const input = await this.body(req)
      const items = Array.isArray(input.items) ? input.items.slice(0, 1000) : []
      for (const item of items) {
        if (!/^[a-z-]{1,32}$/.test(String(item.kind)) || !/^[A-Za-z0-9:._-]{1,128}$/.test(String(item.id))) throw new Error('Invalid sync item.')
        if (!item.deleted && (typeof item.blob !== 'string' || item.blob.length > 512 * 1024)) throw new Error('Invalid sync item.')
      }
      return this.json(res, 200, { version: this.store.pushItems(device.accountId, device.id, items) })
    }
    if (p === '/pairing' && method === 'POST') {
      const device = this.device(req)
      const input = await this.body(req)
      if (!/^[a-f0-9]{64}$/.test(String(input.id)) || typeof input.blob !== 'string' || input.blob.length > 4096) throw new Error('Invalid pairing data.')
      this.store.putPending(`${device.accountId}:${input.id}`, 'pairing', { blob: input.blob }, 10 * MINUTE)
      return this.json(res, 200, { ok: true })
    }
    const pairing = /^\/pairing\/([a-f0-9]{64})$/.exec(p)
    if (pairing && method === 'GET') {
      const device = this.device(req)
      const data = this.store.takePending(`${device.accountId}:${pairing[1]}`, 'pairing')
      if (!data) return this.json(res, 404, { error: 'That pairing code is not valid or has expired.' })
      return this.json(res, 200, data)
    }

    // Eloterm AI (RFC 0008): a pass-through to the model provider for signed-in devices
    if (p === '/ai' || p.startsWith('/ai/')) return elotermAi.handle(this, req, res, p, url.search)

    // the web client
    if (method === 'GET' && p === '/') return this.landing(res)
    if (method === 'GET' && p === '/web') return this.redirect(res, '/web/')
    if (method === 'GET' && p.startsWith('/web/')) return this.static(res, p.slice(5) || 'web.html')

    return this.json(res, 404, { error: 'Not found.' })
  }

  complete(res, pending, identity) {
    return this.redirect(res, this.finishSignIn(pending, identity))
  }

  // Records who signed in and returns where the browser goes next: back to the app with a one-time code, or a page
  // that says the terminal using a device code can go on.
  finishSignIn(pending, identity, accountId = this.store.signInIdentity(identity, pending.linkTo || null)) {
    if (pending.deviceCode) {
      const device = this.store.getPending(pending.deviceCode, 'devicecode')
      if (!device) throw new Error('This code has expired. Start again in the terminal.')
      this.store.updatePending(pending.deviceCode, 'devicecode', { ...device, accountId })
      return `${this.publicUrl}/auth/signed-in`
    }
    const code = random()
    this.store.putPending(code, 'code', { accountId, challenge: pending.challenge, link: Boolean(pending.linkTo) }, 5 * MINUTE)
    const back = new URL(pending.redirectUri)
    back.searchParams.set('code', code)
    back.searchParams.set('state', pending.appState)
    return back.toString()
  }

  // The two steps of a passkey sign-in, called by the passkey page (RFC 0005): options (a fresh challenge) and verify.
  async passkeyStep(req, res, options) {
    const input = await this.body(req)
    const state = String(input.state || '')
    const pending = this.store.getPending(state, 'signin')
    if (!pending || pending.provider !== 'passkey') throw new Error('The sign-in has expired. Start again from the app.')
    const mode = input.mode === 'create' ? 'create' : 'get'
    if (mode === 'get' && pending.linkTo) throw new Error('Add a passkey to link one.')
    const site = new URL(this.publicUrl)
    if (options) {
      const challenge = random()
      const name = String(input.name || '').trim().slice(0, 60)
      if (mode === 'create' && !pending.linkTo && !name) throw new Error('Enter your name.')
      const userId = pending.linkTo ? Buffer.from(pending.linkTo).toString('base64url') : crypto.randomBytes(16).toString('base64url')
      this.store.updatePending(state, 'signin', { ...pending, passkey: { challenge, mode, name, userId } })
      if (mode === 'get') {
        // credential ids are not secret; the page sends the ones it made so browsers without a passkey list still work
        const known = Array.isArray(input.known) ? input.known.filter((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{16,1400}$/.test(id)).slice(0, 10) : []
        return this.json(res, 200, { challenge, rpId: site.hostname, userVerification: 'preferred', timeout: 120000, ...(known.length ? { allowCredentials: known.map((id) => ({ type: 'public-key', id })) } : {}) })
      }
      return this.json(res, 200, {
        challenge,
        rp: { id: site.hostname, name: 'Eloterm' },
        user: { id: userId, name: name || 'Eloterm account', displayName: name || 'Eloterm account' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
        attestation: 'none',
        timeout: 120000,
      })
    }
    const step = pending.passkey
    if (!step || step.mode !== mode) throw new Error('Start the passkey step again.')
    this.store.takePending(state, 'signin') // one try per challenge
    const expect = { challenge: step.challenge, origin: site.origin, rpId: site.hostname }
    let identity
    let accountId
    if (mode === 'create') {
      const created = passkeys.verifyRegistration(input.credential, expect)
      if (this.store.passkey(created.credentialId)) throw new Error('This passkey is already in use.')
      identity = { provider: 'passkey', subject: created.credentialId, name: step.name || null, email: null }
      accountId = this.store.signInIdentity(identity, pending.linkTo || null)
      this.store.addPasskey(accountId, created)
    } else {
      const stored = this.store.passkey(String(input.credential?.rawId || input.credential?.id || ''))
      if (!stored) throw new Error('This passkey is not known here. Create an account with it, or sign in another way.')
      this.store.passkeyUsed(stored.credentialId, passkeys.verifyAssertion(input.credential, stored, expect))
      identity = { provider: 'passkey', subject: stored.credentialId }
      accountId = stored.accountId
    }
    return this.json(res, 200, { next: this.finishSignIn(pending, identity, accountId) })
  }

  // The landing page (RFC 0009): a small terminal that shows the app. Its one inline script is allowed by its hash, and
  // the page may load nothing else, so it reaches no other site and sends nothing back.
  landing(res) {
    if (!this.site) {
      const html = fs.readFileSync(path.join(__dirname, 'site', 'index.html'), 'utf8')
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`)
      const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src ${scripts.join(' ')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
      this.site = { html, csp }
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', 'content-security-policy': this.site.csp, 'x-content-type-options': 'nosniff' })
    res.end(this.site.html)
  }

  static(res, file) {
    const name = file.endsWith('/') || file === '' ? 'web.html' : file
    const resolved = path.resolve(this.webDir, name)
    if (!resolved.startsWith(path.resolve(this.webDir) + path.sep)) return this.json(res, 404, { error: 'Not found.' })
    fs.readFile(resolved, (error, data) => {
      if (error) return this.json(res, 404, { error: 'Not found. Build the web client with npm run build.' })
      const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }[path.extname(resolved)] || 'application/octet-stream'
      res.writeHead(200, { 'content-type': type })
      res.end(data)
    })
  }

  // ---- relay (RFC 0009): pairs an Eloterm host with a viewer and forwards encrypted frames ----
  relay(ws) {
    let state = null // { role, device, channel? }
    const send = (target, message) => {
      if (target.readyState === 1) target.send(JSON.stringify(message))
    }
    const timer = setTimeout(() => { if (!state) ws.close(4001, 'auth') }, 10000)
    ws.on('message', (raw) => {
      let message
      try {
        message = JSON.parse(raw)
      } catch {
        return
      }
      if (!state) {
        clearTimeout(timer)
        const device = message.t === 'auth' ? this.store.deviceByToken(message.token) : null
        if (!device) return ws.close(4001, 'Sign in again.')
        if (message.role === 'host') {
          this.dropHost(device.id)
          state = { role: 'host', device }
          this.hosts.set(device.id, { ws, accountId: device.accountId, name: device.name })
          send(ws, { t: 'ready', role: 'host', deviceId: device.id })
        } else {
          const host = this.hosts.get(String(message.host))
          if (!host || host.accountId !== device.accountId) return ws.close(4004, 'That device is not online.')
          const channel = crypto.randomUUID()
          state = { role: 'viewer', device, channel }
          this.channels.set(channel, { host: host.ws, viewer: ws, hostId: message.host })
          send(ws, { t: 'ready', role: 'viewer', channel })
          send(host.ws, { t: 'open', channel, viewer: { id: device.id, name: device.name } })
        }
        return
      }
      if (message.t !== 'data' || typeof message.payload !== 'string') return
      if (state.role === 'viewer') {
        const channel = this.channels.get(state.channel)
        if (channel) send(channel.host, { t: 'data', channel: state.channel, payload: message.payload })
      } else {
        const channel = this.channels.get(String(message.channel))
        if (channel && channel.host === ws) send(channel.viewer, { t: 'data', payload: message.payload })
      }
    })
    ws.on('close', () => {
      clearTimeout(timer)
      if (!state) return
      if (state.role === 'viewer') {
        const channel = this.channels.get(state.channel)
        if (channel) send(channel.host, { t: 'close', channel: state.channel })
        this.channels.delete(state.channel)
      } else if (this.hosts.get(state.device.id)?.ws === ws) {
        this.hosts.delete(state.device.id)
        for (const [id, channel] of this.channels) {
          if (channel.host === ws) {
            channel.viewer.close(4004, 'The host went offline.')
            this.channels.delete(id)
          }
        }
      }
    })
  }

  dropHost(deviceId) {
    const host = this.hosts.get(deviceId)
    if (host) {
      this.hosts.delete(deviceId)
      host.ws.close(4001, 'Signed out.')
    }
  }

  dropHosts(accountId) {
    for (const [id, host] of this.hosts) if (host.accountId === accountId) this.dropHost(id)
  }
}

if (require.main === module) {
  const server = new ElotermServer()
  server.listen().then((port) => {
    console.log(`Eloterm service on ${server.publicUrl} (port ${port}). Providers: ${providers.configured().map((x) => x.id).join(', ') || 'none configured'}`)
  })
  process.on('SIGINT', () => { server.close(); process.exit(0) })
  process.on('SIGTERM', () => { server.close(); process.exit(0) })
}

module.exports = { ElotermServer, s256, hash }
