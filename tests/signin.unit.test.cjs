// Sign-in providers beyond phase 1 (RFC 0005), against local fakes: company sign-in through any OpenID Connect
// provider (discovery, PKCE, ID token checks) and Apple (a signed client secret, the form-post return, the name given
// only once). Each runs a real Eloterm server in this process and the app's own sign-in client.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const { tempDirs } = require('./helpers.cjs')

const root = tempDirs('signin')
const { ElotermServer } = require('../server/index.cjs')
const { AccountClient } = require('../electron/features/account.cjs')
const { Settings } = require('../electron/lib/settings.cjs')

let server
let url

test.before(async () => {
  server = new ElotermServer({ dbFile: path.join(root, 'server.sqlite') })
  url = `http://127.0.0.1:${await server.listen(0)}`
})

test.after(() => server.close())

const s256 = (v) => crypto.createHash('sha256').update(v).digest('base64url')
const jwt = (claims) => `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.`

async function readForm(req) {
  let body = ''
  for await (const chunk of req) body += chunk
  return new URLSearchParams(body)
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(value))
}

function app(label, follow) {
  const dir = path.join(root, label)
  fs.mkdirSync(dir, { recursive: true })
  const settings = new Settings(path.join(dir, 'settings.json'))
  settings.update({ account: { server: url } })
  const map = new Map()
  const keychain = { getSecret: async (n) => map.get(n) ?? null, setSecret: async (n, v) => { map.set(n, v) }, deleteSecret: async (n) => { map.delete(n) }, hasSecret: async (n) => map.has(n) }
  return new AccountClient({ settings, keychain, openExternal: follow, cacheFile: path.join(dir, 'account.json'), deviceName: label })
}

// A browser that follows redirects, as a person clicking through would.
async function follow(start) {
  let next = start
  for (let i = 0; i < 8; i++) {
    const r = await fetch(next, { redirect: 'manual' })
    if (r.status !== 302) return r
    next = new URL(r.headers.get('location'), next).toString()
  }
  return null
}

test('company sign-in through an OpenID Connect provider', async () => {
  const codes = new Map()
  let base
  const fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x')
    if (u.pathname === '/.well-known/openid-configuration') {
      return json(res, 200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, userinfo_endpoint: `${base}/userinfo` })
    }
    if (u.pathname === '/authorize') {
      assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
      assert.equal(u.searchParams.get('scope'), 'openid email profile')
      codes.set('oidc-code', u.searchParams.get('code_challenge'))
      res.writeHead(302, { location: `${u.searchParams.get('redirect_uri')}?code=oidc-code&state=${u.searchParams.get('state')}` })
      return res.end()
    }
    if (u.pathname === '/token') {
      const form = await readForm(req)
      assert.equal(form.get('client_secret'), 'company-secret')
      assert.equal(s256(form.get('code_verifier')), codes.get(form.get('code')), 'PKCE verifier matches')
      return json(res, 200, { access_token: 'at', id_token: jwt({ iss: base, aud: 'orbit', sub: 'emp-7', exp: Math.floor(Date.now() / 1000) + 60 }) })
    }
    if (u.pathname === '/userinfo') {
      assert.equal(req.headers.authorization, 'Bearer at')
      return json(res, 200, { sub: 'emp-7', name: 'Rui Mabote', email: 'rui@acme.example', email_verified: true })
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((r) => fake.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${fake.address().port}`
  Object.assign(process.env, { ELOTERM_OIDC_ISSUER: base, ELOTERM_OIDC_CLIENT_ID: 'orbit', ELOTERM_OIDC_CLIENT_SECRET: 'company-secret', ELOTERM_OIDC_NAME: 'Acme' })
  try {
    const offered = await (await fetch(`${url}/auth/providers`)).json()
    assert.ok(offered.some((p) => p.id === 'oidc' && p.name === 'Acme'), 'offered under the company name')
    const status = await app('acme', follow).signIn('oidc')
    assert.equal(status.signedIn, true)
    assert.equal(status.account.name, 'Rui Mabote')
    assert.equal(status.account.email, 'rui@acme.example')
    const identity = server.store.db.prepare("SELECT subject FROM identities WHERE provider = 'oidc'").get()
    assert.equal(identity.subject, `${base}|emp-7`, 'the issuer is part of the subject')

    // an ID token for another application is refused
    const { idTokenClaims } = require('../server/providers.cjs')
    assert.throws(() => idTokenClaims(jwt({ iss: base, aud: 'other', sub: 'x', exp: Date.now() / 1000 + 60 }), { issuer: base, audience: 'orbit' }), /another application/)
    assert.throws(() => idTokenClaims(jwt({ iss: base, aud: 'orbit', sub: 'x', exp: 1 }), { issuer: base, audience: 'orbit' }), /expired/)
  } finally {
    for (const k of ['ELOTERM_OIDC_ISSUER', 'ELOTERM_OIDC_CLIENT_ID', 'ELOTERM_OIDC_CLIENT_SECRET', 'ELOTERM_OIDC_NAME']) delete process.env[k]
    fake.close()
  }
})

test('Sign in with Apple: a signed client secret and the form-post return', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  let base
  const fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x')
    if (u.pathname === '/auth/token') {
      const form = await readForm(req)
      // the client secret is an ES256 JWT from the team's key, for this Services ID
      const [h, c, sig] = form.get('client_secret').split('.')
      assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')))
      const header = JSON.parse(Buffer.from(h, 'base64url'))
      const claims = JSON.parse(Buffer.from(c, 'base64url'))
      assert.deepEqual([header.alg, header.kid, claims.iss, claims.sub, claims.aud], ['ES256', 'KEY123', 'TEAM9', 'com.example.eloterm', 'https://appleid.apple.com'])
      assert.equal(form.get('code'), 'apple-code')
      return json(res, 200, { access_token: 'a', id_token: jwt({ iss: 'https://appleid.apple.com', aud: 'com.example.eloterm', sub: '001234.abcd', email: 'lin@privaterelay.appleid.com', email_verified: 'true', exp: Math.floor(Date.now() / 1000) + 60 }) })
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((r) => fake.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${fake.address().port}`
  Object.assign(process.env, {
    ELOTERM_APPLE_CLIENT_ID: 'com.example.eloterm', ELOTERM_APPLE_TEAM_ID: 'TEAM9', ELOTERM_APPLE_KEY_ID: 'KEY123', ELOTERM_APPLE_AUTH: base,
    // keys are often pasted into an environment file with escaped line breaks
    ELOTERM_APPLE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n'),
  })
  // Apple's page posts a form back to the server; this browser does what that form does
  const apple = async (start) => {
    const r = await fetch(start, { redirect: 'manual' })
    const authorize = new URL(r.headers.get('location'))
    assert.equal(authorize.origin + authorize.pathname, `${base}/auth/authorize`)
    assert.equal(authorize.searchParams.get('response_mode'), 'form_post')
    const back = await fetch(authorize.searchParams.get('redirect_uri'), {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'apple-code', user: JSON.stringify({ name: { firstName: 'Lin', lastName: 'Chau' } }) }),
    })
    assert.equal(back.status, 302)
    await fetch(back.headers.get('location'))
  }
  try {
    const status = await app('apple', apple).signIn('apple')
    assert.equal(status.account.name, 'Lin Chau')
    assert.equal(status.account.email, 'lin@privaterelay.appleid.com')
    // a GET to Apple's callback is not how Apple returns, and a POST to another provider's callback is refused
    const stray = await fetch(`${url}/auth/callback/github`, { method: 'POST', body: 'state=x' })
    assert.equal(stray.status, 404)
  } finally {
    for (const k of ['ELOTERM_APPLE_CLIENT_ID', 'ELOTERM_APPLE_TEAM_ID', 'ELOTERM_APPLE_KEY_ID', 'ELOTERM_APPLE_AUTH', 'ELOTERM_APPLE_PRIVATE_KEY']) delete process.env[k]
    fake.close()
  }
})

// ---- passkeys, with a software authenticator ----

function cbor(value) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n])
    if (n < 256) return Buffer.from([(major << 5) | 24, n])
    if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b }
    const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b
  }
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value)
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value])
  if (typeof value === 'string') { const b = Buffer.from(value); return Buffer.concat([head(3, b.length), b]) }
  const entries = value instanceof Map ? [...value] : Object.entries(value)
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, v]) => [cbor(k), cbor(v)])])
}

function authenticator() {
  const keys = []
  const rpHash = (rpId) => crypto.createHash('sha256').update(rpId).digest()
  return {
    keys,
    create(options, origin) {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
      const jwk = publicKey.export({ format: 'jwk' })
      const id = crypto.randomBytes(16)
      keys.push({ id, privateKey, counter: 0, rpId: options.rp.id, userId: options.user.id })
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin }))
      const idLength = Buffer.alloc(2)
      idLength.writeUInt16BE(id.length)
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]))
      const authData = Buffer.concat([rpHash(options.rp.id), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), idLength, id, cose])
      return { id: id.toString('base64url'), rawId: id.toString('base64url'), type: 'public-key', response: { clientDataJSON: clientDataJSON.toString('base64url'), attestationObject: cbor({ fmt: 'none', attStmt: {}, authData }).toString('base64url') } }
    },
    get(options, origin, key = keys[0]) {
      key.counter += 1
      const counter = Buffer.alloc(4)
      counter.writeUInt32BE(key.counter)
      const authData = Buffer.concat([rpHash(options.rpId), Buffer.from([0x05]), counter])
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin }))
      const signature = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(clientDataJSON).digest()]), key.privateKey)
      return { id: key.id.toString('base64url'), rawId: key.id.toString('base64url'), type: 'public-key', response: { clientDataJSON: clientDataJSON.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: signature.toString('base64url'), userHandle: key.userId } }
    },
  }
}

test('passkeys: create an account, sign in on another device, refuse replays and other sites', async () => {
  const site = new ElotermServer({ dbFile: path.join(root, 'passkeys.sqlite') })
  const port = await site.listen(0)
  site.publicUrl = `http://localhost:${port}` // passkeys need a name, not an IP address
  const direct = `http://127.0.0.1:${port}`
  const origin = site.publicUrl
  const device = authenticator()
  try {
    // the main test server is reached by IP address, so it does not offer passkeys
    assert.ok(!(await (await fetch(`${url}/auth/providers`)).json()).some((p) => p.id === 'passkey'))
    assert.ok((await (await fetch(`${direct}/auth/providers`)).json()).some((p) => p.id === 'passkey'))

    const post = async (route, body) => {
      const r = await fetch(`${direct}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return { status: r.status, body: await r.json() }
    }
    // a browser on the passkey page: reads its state, asks for options, lets the authenticator answer
    const browser = (mode, { name = '', tamper } = {}) => async (start) => {
      const html = await (await fetch(start.replace(origin, direct))).text()
      assert.match(html, /<script src="\/auth\/passkey.js"><\/script>/)
      const state = /data-state="([^"]+)"/.exec(html)[1]
      const options = await post('/auth/passkey/options', { state, mode, name })
      assert.equal(options.status, 200, JSON.stringify(options.body))
      let credential = mode === 'create' ? device.create(options.body, origin) : device.get(options.body, origin)
      if (tamper) credential = tamper(credential, options.body)
      const done = await post('/auth/passkey/verify', { state, mode, credential })
      if (done.status !== 200) throw new Error(done.body.error)
      if (done.body.next.startsWith('eloterm://')) linkTo(done.body.next) // the system hands the link to the app
      else await fetch(done.body.next.replace(origin, direct))
    }
    let linkTo = () => {}
    const client = (label, open) => {
      const a = app(label, open)
      a.settings.update({ account: { server: direct } })
      return a
    }

    const created = await client('pk1', browser('create', { name: 'Ada Nhaca' })).signIn('passkey')
    assert.equal(created.account.name, 'Ada Nhaca')
    assert.deepEqual(created.providers, ['passkey'])
    assert.equal(site.store.db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 1, 'only the public key is kept')

    const again = await client('pk2', browser('get')).signIn('passkey')
    assert.equal(again.account.id, created.account.id, 'the passkey signs in to the same account')

    // a terminal signs in with a code; on a server with passkeys only, the code page must offer the passkey
    const terminal = client('pk3', () => {})
    terminal.onEvent = async (e) => {
      if (e.type !== 'device-code') return
      const form = await (await fetch(e.verificationUri.replace(origin, direct))).text()
      assert.match(form, /<button name="provider" value="passkey">Passkey<\/button>/)
      const next = await fetch(`${direct}/device/start?${new URLSearchParams({ user_code: e.userCode.toLowerCase(), provider: 'passkey' })}`, { redirect: 'manual' })
      assert.equal(next.status, 302)
      await browser('get')(`${direct}${next.headers.get('location')}`)
    }
    const byCode = await terminal.signInWithCode({ intervalMs: 50, timeoutMs: 10000 })
    assert.equal(byCode.account.id, created.account.id, 'the code signs the terminal in to the passkey\'s account')

    // failures go straight to the passkey page (through the app, a failed sign-in would wait for its return)
    const page = () => `${direct}/auth/start?${new URLSearchParams({ provider: 'passkey', code_challenge: 'c'.repeat(43), redirect_uri: 'http://127.0.0.1:9/callback', state: 's' })}`
    const otherSite = (c) => {
      const data = JSON.parse(Buffer.from(c.response.clientDataJSON, 'base64url'))
      return { ...c, response: { ...c.response, clientDataJSON: Buffer.from(JSON.stringify({ ...data, origin: 'https://evil.example' })).toString('base64url') } }
    }
    await assert.rejects(browser('get', { tamper: otherSite })(page()), /another site/)
    const saved = device.keys[0].counter
    device.keys[0].counter = 0
    await assert.rejects(browser('get')(page()), /copied/, 'a counter that goes back is refused')
    device.keys[0].counter = saved + 5
    await assert.rejects(browser('get', { tamper: (c) => ({ ...c, response: { ...c.response, signature: Buffer.from('nope').toString('base64url') } }) })(page()), /signature/)
    await assert.rejects(browser('create')(page()), /name/, 'a new account needs a name')

    // a second passkey can be added to the account; the account still shows one passkey way to sign in
    const owner = client('pk6', browser('get'))
    await owner.signIn('passkey')
    owner.openExternal = browser('create')
    const linked = await owner.link('passkey')
    assert.deepEqual(linked.providers, ['passkey'])
    assert.equal(site.store.db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE account_id = ?').get(created.account.id).n, 2)
    await assert.rejects(owner.unlink('passkey'), /only way/)

    // an installed app is sent back by its eloterm:// link instead of a loopback address
    const installed = client('pk7', browser('get'))
    installed.useLink = () => true
    linkTo = (link) => {
      assert.match(link, /^eloterm:\/\/auth\/callback\?code=/)
      assert.equal(installed.handleLink(link.replace(/state=[^&]+/, 'state=wrong')), false, 'a link for another sign-in is ignored')
      assert.equal(installed.handleLink(link), true)
    }
    assert.equal((await installed.signIn('passkey')).account.id, created.account.id)
    // only that exact link is accepted as a return address
    const stray = await fetch(`${direct}/auth/start?${new URLSearchParams({ provider: 'passkey', code_challenge: 'c'.repeat(43), redirect_uri: 'eloterm://evil/callback', state: 's' })}`)
    assert.equal(stray.status, 400)
  } finally {
    site.close()
  }
})

// A development build shares the installed app's desktop name, so the system may call it the eloterm:// handler while
// the links still go to the installed app: it must use the loopback address instead (RFC 0005).
test('only a copy that takes eloterm:// links waits for one', () => {
  const { takesLinks, linksReachApp } = require('../electron/features/account.cjs')
  const app = (isPackaged, handler) => ({ isPackaged, isDefaultProtocolClient: (s) => s === 'eloterm' && handler })
  assert.equal(linksReachApp(app(false, true), {}), false) // development build, installed app owns the scheme
  assert.equal(linksReachApp(app(false, true), { ELOTERM_PROTOCOL: '1' }), true)
  assert.equal(linksReachApp(app(true, true), {}), true) // installed build
  assert.equal(linksReachApp(app(true, false), {}), false) // installed, but another app owns the scheme
  assert.equal(takesLinks(app(false, false), {}), false)
})
