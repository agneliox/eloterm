// The Eloterm service and its clients (RFC 0005, RFC 0009, RFC 0010): sign-in through the browser flow (PKCE, loopback)
// and the device code, linked providers, devices, sign-out and deletion against a real server in this process with the
// development provider; GitHub sign-in against a local fake of GitHub; and end-to-end encrypted sync between two
// simulated devices (the server only ever holds ciphertext). Each device has its own folders and keychain.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { tempDirs } = require('./helpers.cjs')

const root = tempDirs('service')
process.env.ELOTERM_DEV_PROVIDER = '1'
const { ElotermServer } = require('../server/index.cjs')
const { AccountClient } = require('../electron/features/account.cjs')
const { SyncEngine } = require('../electron/features/sync.cjs')
const { Settings } = require('../electron/lib/settings.cjs')
const { HistoryStore } = require('../electron/lib/history.cjs')

let server
let url

test.before(async () => {
  server = new ElotermServer({ dbFile: path.join(root, 'server.sqlite') })
  const port = await server.listen(0)
  url = `http://127.0.0.1:${port}`
})

test.after(() => server.close())

function fakeKeychain() {
  const map = new Map()
  return {
    getSecret: async (n) => map.get(n) ?? null,
    setSecret: async (n, v) => { map.set(n, v) },
    deleteSecret: async (n) => { map.delete(n) },
    hasSecret: async (n) => map.has(n),
    map,
  }
}

// A person in a browser: opens the sign-in page, types a name into the development form, follows the redirect home.
function browserAs(name) {
  return async (startUrl) => {
    const page = await fetch(startUrl, { redirect: 'manual' })
    const html = await page.text()
    const state = /name="state" value="([^"]+)"/.exec(html)[1]
    const done = await fetch(`${url}/auth/dev`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ state, name }) })
    assert.equal(done.status, 302)
    const back = done.headers.get('location')
    assert.match(back, /^http:\/\/127\.0\.0\.1:\d+\/callback\?code=/)
    await fetch(back)
  }
}

function device(label, name) {
  const dir = path.join(root, label)
  fs.mkdirSync(dir, { recursive: true })
  const settings = new Settings(path.join(dir, 'settings.json'))
  settings.update({ account: { server: url } })
  const keychain = fakeKeychain()
  const events = []
  const account = new AccountClient({ settings, keychain, openExternal: browserAs(name), onEvent: (e) => events.push(e), cacheFile: path.join(dir, 'account.json'), deviceName: label })
  const history = new HistoryStore(path.join(dir, 'history.sqlite'))
  const sync = new SyncEngine({ settings, keychain, account, getHistory: () => history, dataDir: dir, skillsDir: path.join(dir, 'skills') })
  return { dir, settings, keychain, account, history, sync, events }
}

test('the landing page at / allows only its own inline script; /web still opens the web client', async () => {
  const res = await fetch(`${url}/`)
  assert.equal(res.status, 200)
  const html = await res.text()
  assert.match(html, /Eloterm/)
  const csp = res.headers.get('content-security-policy')
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  const hash = require('node:crypto').createHash('sha256').update(script).digest('base64')
  assert.ok(csp.includes(`'sha256-${hash}'`))
  assert.match(csp, /default-src 'none'/)
  assert.doesNotMatch(csp.match(/script-src [^;]*/)[0], /unsafe/)
  assert.doesNotMatch(csp, /connect-src/)
  const web = await fetch(`${url}/web`, { redirect: 'manual' })
  assert.equal(web.headers.get('location'), '/web/')
})

test('browser sign-in with PKCE, device code, devices, sign-out and delete', async () => {
  const a = device('laptop', 'Ada')
  assert.deepEqual((await a.account.providers()).map((p) => p.id), ['dev'])
  const status = await a.account.signIn('dev')
  assert.equal(status.signedIn, true)
  assert.equal(status.account.name, 'Ada')
  assert.deepEqual(status.providers, ['dev'])
  assert.match(a.keychain.map.get('account.token'), /^orb_/)
  assert.ok(!fs.readFileSync(path.join(a.dir, 'account.json'), 'utf8').includes('orb_'), 'the token is never in the cache file')

  // the same person on a second device, by device code
  const b = device('desktop', 'Ada')
  const signing = b.account.signInWithCode({ intervalMs: 50 })
  let code
  for (let i = 0; i < 100 && !code; i++) {
    code = b.events.find((e) => e.type === 'device-code')
    await new Promise((r) => setTimeout(r, 20))
  }
  const page = await fetch(`${url}/device/start?${new URLSearchParams({ user_code: code.userCode.toLowerCase(), provider: 'dev' })}`, { redirect: 'manual' })
  const form = await (await fetch(new URL(page.headers.get('location'), url), { redirect: 'manual' })).text()
  const state = /name="state" value="([^"]+)"/.exec(form)[1]
  await fetch(`${url}/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ state, name: 'Ada' }) })
  const bStatus = await signing
  assert.equal(bStatus.account.id, status.account.id)

  const devices = await a.account.devices()
  assert.deepEqual(devices.map((d) => [d.name, d.current]), [['laptop', true], ['desktop', false]])

  // a device link (the QR code): one use, only for a signed-in device, and it can be cancelled
  const redeem = (code, name = 'Phone') => fetch(`${url}/auth/device-link/redeem`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, device_name: name }) })
  assert.equal((await fetch(`${url}/auth/device-link`, { method: 'POST' })).status, 401, 'asking for a link needs a signed-in device')
  const link = await a.account.createDeviceLink()
  assert.equal(link.expires_in, 300)
  assert.ok(link.code.length >= 32, 'the link code cannot be guessed (192 bits)')
  const phone = await redeem(link.code)
  assert.equal(phone.status, 200)
  const joined = await phone.json()
  assert.match(joined.token, /^orb_/)
  assert.equal(joined.account.id, status.account.id, 'the phone joins the same account')
  assert.equal((await redeem(link.code)).status, 400, 'a link works once')
  assert.equal((await redeem('made-up')).status, 400)
  const cancelled = await a.account.createDeviceLink()
  await a.account.cancelDeviceLink(cancelled.code)
  assert.equal((await redeem(cancelled.code)).status, 400, 'a cancelled link no longer works')
  assert.deepEqual((await a.account.devices()).map((d) => d.name), ['laptop', 'desktop', 'Phone'])
  await a.account.revokeDevice(joined.deviceId)

  // unlinking the only provider is refused
  await assert.rejects(a.account.unlink('dev'), /only way to sign in/)

  // sign out the desktop remotely: its next request finds it signed out
  await a.account.revokeDevice(bStatus.deviceId)
  await assert.rejects(b.account.refresh(), /signed out/)
  assert.equal((await b.account.status()).signedIn, false)
  assert.equal(b.keychain.map.has('account.token'), false)

  // a PKCE code cannot be used with the wrong verifier
  const res = await fetch(`${url}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'nope', code_verifier: 'x' }) })
  assert.equal(res.status, 400)
  // the return address must be on this computer
  const bad = await fetch(`${url}/auth/start?${new URLSearchParams({ provider: 'dev', redirect_uri: 'https://evil.example/cb', code_challenge: 'a'.repeat(43), state: 's' })}`)
  assert.equal(bad.status, 400)

  await a.account.deleteAccount()
  assert.equal((await a.account.status()).signedIn, false)
  const again = device('laptop2', 'Ada')
  const fresh = await again.account.signIn('dev')
  assert.notEqual(fresh.account.id, status.account.id, 'deleting the account removed it')
})

test('GitHub sign-in and linking through the service, against a fake GitHub', async () => {
  const fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x')
    if (u.pathname === '/login/oauth/authorize') {
      res.writeHead(302, { location: `${u.searchParams.get('redirect_uri')}?code=gh-code&state=${u.searchParams.get('state')}` })
      return res.end()
    }
    if (u.pathname === '/login/oauth/access_token') {
      let body = ''
      for await (const c of req) body += c
      const form = new URLSearchParams(body)
      assert.equal(form.get('client_secret'), 'secret')
      assert.equal(form.get('code'), 'gh-code')
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ access_token: 'gho_x' }))
    }
    if (u.pathname === '/user') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ id: 42, login: 'octo', name: 'Octo Cat', email: null }))
    }
    if (u.pathname === '/user/emails') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify([{ email: 'octo@example.com', primary: true, verified: true }]))
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((r) => fake.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${fake.address().port}`
  Object.assign(process.env, { ELOTERM_GITHUB_CLIENT_ID: 'id', ELOTERM_GITHUB_CLIENT_SECRET: 'secret', ELOTERM_GITHUB_OAUTH: base, ELOTERM_GITHUB_API: base })
  try {
    const d = device('gh', 'Octo')
    const follow = async (start) => {
      let next = start
      for (let i = 0; i < 6; i++) {
        const r = await fetch(next, { redirect: 'manual' })
        if (r.status !== 302) break
        next = new URL(r.headers.get('location'), next).toString()
      }
    }
    // signed in with one provider, the person links GitHub, then unlinks the first
    await d.account.signIn('dev')
    d.account.openExternal = follow
    const linked = await d.account.link('github')
    assert.deepEqual(linked.providers, ['dev', 'github'])
    const unlinked = await d.account.unlink('dev')
    assert.deepEqual(unlinked.providers, ['github'])
    // signing in with GitHub on a new device reaches the same account
    const e = device('gh2', 'unused')
    e.account.openExternal = follow
    const status = await e.account.signIn('github')
    assert.equal(status.account.id, linked.account.id)
    assert.deepEqual(status.providers, ['github'])
    // a brand-new GitHub person gets a new account named from GitHub
    server.store.db.prepare("DELETE FROM identities WHERE provider = 'github'").run()
    const f = device('gh3', 'unused')
    f.account.openExternal = follow
    const fresh = await f.account.signIn('github')
    assert.equal(fresh.account.name, 'Octo Cat')
    assert.equal(fresh.account.email, 'octo@example.com')
  } finally {
    for (const k of ['ELOTERM_GITHUB_CLIENT_ID', 'ELOTERM_GITHUB_CLIENT_SECRET', 'ELOTERM_GITHUB_OAUTH', 'ELOTERM_GITHUB_API']) delete process.env[k]
    fake.close()
  }
})

test('sync: end-to-end encrypted history, settings, conversations and skills between two devices', async () => {
  const a = device('sync-a', 'Grace')
  const b = device('sync-b', 'Grace')
  await a.account.signIn('dev')
  await b.account.signIn('dev')

  a.history.add({ command: 'make deploy TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789', cwd: '/srv', exitCode: 0, outputTail: 'secret output' })
  a.settings.update({ theme: 'light', workspace: { tabs: [], activeTab: null } })
  a.sync.markSettingsChanged()
  fs.writeFileSync(path.join(a.dir, 'ai-conversations.json'), JSON.stringify([{ id: 'c1', title: 'why', updatedAt: Date.now(), messages: [{ role: 'user', content: 'zebra question' }] }]))
  fs.mkdirSync(path.join(a.dir, 'skills', 'deploy'), { recursive: true })
  fs.writeFileSync(path.join(a.dir, 'skills', 'deploy', 'SKILL.md'), '---\nname: deploy\ndescription: d\n---\nSteps.')
  a.sync.workspaces.save('api project', [
    { title: 'api', private: false, panes: [{ cwd: '/srv/api' }, { cwd: '/srv/api/tests' }] },
    { title: 'private 2', private: true, panes: [{ cwd: '/home/grace/diary' }] },
  ])

  a.sync.runbooks.save({ name: 'publish notes', steps: ['git tag v{version}'] })
  a.settings.update({ guard: { hosts: ['db.internal.example'] } })
  a.sync.markSettingsChanged()

  const enabled = await a.sync.enable()
  assert.match(enabled.recoveryKey, /^ELOTERM-/)
  assert.equal(enabled.status.error, null)

  // the server holds only ciphertext
  const rows = server.store.db.prepare('SELECT kind, blob FROM sync_items').all()
  assert.ok(rows.length >= 4)
  const raw = JSON.stringify(rows)
  for (const plain of ['make deploy', '/srv', 'light', 'Steps.', 'secret output', 'zebra question', 'api project', 'publish notes', 'git tag', 'db.internal.example']) assert.ok(!raw.includes(plain), `server saw ${plain}`)

  // the second device needs the key: a wrong one is refused, a pairing code works
  const needs = await b.sync.enable()
  assert.equal(needs.recoveryKey, null)
  assert.match(needs.status.error, /already syncs/)
  await assert.rejects(b.sync.useRecoveryKey(require('../electron/lib/e2e.cjs').recoveryKey(Buffer.alloc(32, 7))), /does not open/)
  const code = await a.sync.createPairingCode()
  const status = await b.sync.usePairingCode(code)
  assert.equal(status.error, null)
  await assert.rejects(b.sync.usePairingCode(code), /not valid or has expired/) // one use only

  const got = b.history.search({})
  assert.equal(got.length, 1)
  assert.match(got[0].command, /^make deploy/)
  assert.ok(!got[0].command.includes('ghp_abcdef'), 'secrets are masked before syncing')
  assert.equal(got[0].outputTail, null, 'output stays on the device that ran it')
  assert.equal(b.settings.get().theme, 'light')
  assert.equal(b.settings.get().workspace, null, 'the workspace is per device')
  assert.equal(JSON.parse(fs.readFileSync(path.join(b.dir, 'ai-conversations.json'), 'utf8'))[0].id, 'c1')
  assert.match(fs.readFileSync(path.join(b.dir, 'skills', 'deploy', 'SKILL.md'), 'utf8'), /Steps\./)

  const [workspace] = b.sync.workspaces.list()
  assert.equal(workspace.name, 'api project')
  assert.deepEqual(workspace.tabs, [{ title: 'api', panes: [{ cwd: '/srv/api' }, { cwd: '/srv/api/tests' }] }], 'private tabs are never saved')

  const [runbook] = b.sync.runbooks.list()
  assert.deepEqual([runbook.name, runbook.steps], ['publish notes', ['git tag v{version}']])
  assert.deepEqual(b.settings.get().guard.hosts, ['db.internal.example'], 'a production host is marked on every device')

  // deletions on B reach A
  b.sync.runbooks.delete(runbook.id)
  b.history.delete(got[0].id)
  b.sync.workspaces.delete(workspace.id)
  await b.sync.now()
  await a.sync.now()
  assert.equal(a.history.search({}).length, 0)
  assert.equal(a.sync.workspaces.list().length, 0)
  assert.equal(a.sync.runbooks.list().length, 0)

  // settings merge field by field: A changes the theme, B the assistant context, both win
  a.settings.update({ theme: 'dark' })
  a.sync.markSettingsChanged()
  await new Promise((r) => setTimeout(r, 5))
  b.settings.update({ ai: { context: 'none' } })
  b.sync.markSettingsChanged()
  await b.sync.now() // B pushes first, A's change is newer but not pushed yet
  await a.sync.now()
  await b.sync.now()
  for (const d of [a, b]) {
    assert.equal(d.settings.get().theme, 'dark', 'A\'s theme reached both')
    assert.equal(d.settings.get().ai.context, 'none', 'B\'s context reached both')
  }

  // the recovery key restores on a third device
  const c = device('sync-c', 'Grace')
  await c.account.signIn('dev')
  await c.sync.enable()
  const restored = await c.sync.useRecoveryKey(enabled.recoveryKey.toLowerCase())
  assert.equal(restored.error, null)
  assert.equal(c.settings.get().theme, 'dark', "a new device's defaults do not overwrite synced choices")
  assert.equal(c.settings.get().ai.context, 'none')
})
