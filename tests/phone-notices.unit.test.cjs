// Notices on the person's phone (RFC 0009): the encryption against the example in RFC 8291, the signature, which
// addresses are accepted, when the person counts as away, and that removing a device ends its notices.
const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const http = require('node:http')
const push = require('../electron/lib/push.cjs')
const { PhoneNotices } = require('../electron/host/phone-notices.cjs')
const { idle } = require('../electron/lib/idle.cjs')

const from = (text) => Buffer.from(text, 'base64url')

function phone(endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = crypto.randomBytes(16)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { x, y, d } = privateKey.export({ format: 'jwk' })
  return { ecdh, auth, publicKey, subscription: { endpoint, p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url'), vapid: { x, y, d } } }
}

// what the phone's browser does with a message
function decrypt(body, { ecdh, auth }) {
  const salt = body.subarray(0, 16)
  const sender = body.subarray(21, 21 + body[20])
  const sealed = body.subarray(21 + body[20])
  const hkdf = (secret, s, info, length) => Buffer.from(crypto.hkdfSync('sha256', secret, s, info, length))
  const ikm = hkdf(ecdh.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]), 32)
  const open = crypto.createDecipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12))
  open.setAuthTag(sealed.subarray(-16))
  const padded = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()])
  return padded.subarray(0, padded.lastIndexOf(2)).toString()
}

test('the encryption gives the bytes of the example in RFC 8291', () => {
  const body = push.encrypt(
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    'When I grow up, I want to be a watermelon',
    { pad: 0, fixed: { privateKey: from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: from('DGv6ra1nlYgDCS1FRnbzlw') } },
  )
  assert.equal(body.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
})

test('a notice reaches the push service sealed and signed; an ended subscription says so', async () => {
  const p = phone()
  const seen = []
  let status = 201
  const service = http.createServer((req, res) => {
    const parts = []
    req.on('data', (d) => parts.push(d))
    req.on('end', () => { seen.push({ headers: req.headers, body: Buffer.concat(parts) }); res.writeHead(status); res.end() })
  })
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve))
  try {
    const origin = `http://127.0.0.1:${service.address().port}`
    const subscription = push.parseSubscription({ ...p.subscription, endpoint: `${origin}/x` }, () => true)
    assert.equal(await push.sendPush(subscription, { title: 'Finished: make' }), 'sent')
    const { headers, body } = seen[0]
    assert.ok(!body.includes('make'))
    assert.deepEqual(JSON.parse(decrypt(body, p)), { title: 'Finished: make' })
    assert.equal(headers['content-encoding'], 'aes128gcm')
    const [, head, claims, signature] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=/.exec(headers.authorization)
    assert.equal(JSON.parse(from(claims)).aud, origin)
    assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: p.publicKey, dsaEncoding: 'ieee-p1363' }, from(signature)))
    // a short and a longer message have the same size on the way
    await push.sendPush(subscription, { title: 'Finished: make the whole thing and then some more' })
    assert.equal(seen[1].body.length, body.length)
    status = 410
    assert.equal(await push.sendPush(subscription, {}), 'gone')
    status = 500
    await assert.rejects(push.sendPush(subscription, {}), /refused the notice \(500\)/)
  } finally {
    service.close()
  }
})

test('only the browsers\' push services are contacted, and broken keys are refused', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) assert.equal(push.knownService(ok), true, ok)
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.net/x', 'https://localhost/x', 'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'https://a@web.push.apple.com/x', 'nonsense', 'https://192.168.1.1/']) assert.equal(push.knownService(bad), false, bad)
  const good = phone().subscription
  assert.equal(push.parseSubscription(good).endpoint, good.endpoint)
  assert.throws(() => push.parseSubscription({ ...good, p256dh: Buffer.alloc(65, 4).toString('base64url') }))
  assert.throws(() => push.parseSubscription({ ...good, auth: 'short' }))
  assert.throws(() => push.parseSubscription({ ...good, vapid: {} }))
  assert.throws(() => push.parseSubscription(undefined))
})

// a host with one approved device that asked for notices
function setup({ window = true } = {}) {
  const t = { clock: 1_000_000, sent: [], asked: 0, result: 'sent' }
  const clients = new Set(window ? [{ window: true, send: () => { t.asked++ } }] : [])
  const config = { enabled: true, deviceId: 'machine', approved: [{ id: 'phone', push: { endpoint: 'e1' } }, { id: 'tablet' }] }
  const remote = { host: { clients, config: { noticeSeconds: 30 } }, settings: () => config, save: (patch) => Object.assign(config, patch), notify() {} }
  t.notices = new PhoneNotices(remote, { send: async (subscription, message) => { t.sent.push({ to: subscription.endpoint, ...message }); return t.result }, now: () => t.clock, askMs: 1e6 })
  return Object.assign(t, { config, clients })
}
const ended = (t, session = {}, entry = {}) => t.notices.commandEnded({ id: 's1', privateSession: false, agent: false, ...session }, { id: 'c1', command: 'make --token abcdef123456', durationMs: 60000, exitCode: 0, tabTitle: 'build', ...entry })

test('with the window closed a notice goes at once, masked, only to devices that asked', () => {
  const t = setup({ window: false })
  ended(t)
  assert.equal(t.sent.length, 1)
  assert.equal(t.sent[0].to, 'e1')
  assert.match(t.sent[0].body, /^Took 1 min in build on /)
  assert.ok(!t.sent[0].title.includes('abcdef'))
  assert.deepEqual([t.sent[0].host, t.sent[0].session], ['machine', 's1'])
  ended(t, { privateSession: true })
  ended(t, { agent: true })
  ended(t, {}, { durationMs: 1000 })
  assert.equal(t.sent.length, 1, 'private tabs, the agent and quick commands stay silent')
})

test('with the window open it waits: away sends it, using the computer drops it', () => {
  const away = setup()
  ended(away)
  assert.equal(away.asked, 1)
  away.clock += 30000
  away.notices.presence({ idleMs: 40000 }) // last used before the command ended
  assert.equal(away.sent.length, 0)
  away.clock += 90000
  away.notices.presence({ idleMs: 130000 })
  assert.equal(away.sent.length, 1)

  const here = setup()
  ended(here)
  here.clock += 30000
  here.notices.presence({ idleMs: 5000 })
  here.clock += 600000
  here.notices.presence({ idleMs: 600000 })
  assert.equal(here.sent.length, 0)

  const locked = setup()
  ended(locked)
  locked.notices.presence({ idleMs: 0, locked: true })
  assert.equal(locked.sent.length, 1)

  const closed = setup()
  ended(closed)
  closed.clients.clear()
  closed.notices.check()
  assert.equal(closed.sent.length, 1, 'the window closing sends what waits')

  const silent = setup()
  ended(silent)
  silent.clock += 5 * 60000
  silent.notices.check()
  assert.equal(silent.sent.length, 1, 'a window that never answers does not hold it for ever')
})

test('an agent\'s question waits through use of the computer, until it is answered', () => {
  const t = setup()
  t.notices.add({ key: 'q1', title: 'An agent needs you', session: 'agents', keep: true })
  t.notices.add({ key: 'q2', title: 'An agent needs you', session: 'agents', keep: true })
  for (let i = 0; i < 60; i++) {
    t.clock += 10000
    t.notices.presence({ idleMs: 1000 })
    t.notices.check()
  }
  assert.equal(t.sent.length, 0, 'ten minutes at the computer: nothing sent')
  t.notices.cancel('q1')
  t.clock += 130000
  t.notices.presence({ idleMs: 130000 })
  assert.deepEqual(t.sent.map((m) => m.tag), ['q2'])
})

// the service worker in a stand-in browser
function worker({ page } = {}) {
  const on = {}
  const t = { shown: [], opened: [], posted: [] }
  const self = {
    addEventListener: (type, run) => { on[type] = run },
    registration: { showNotification: async (title, options) => t.shown.push({ title, ...options }) },
    clients: { matchAll: async () => (page ? [{ focus: async () => {}, postMessage: (m) => t.posted.push(m) }] : []), openWindow: async (url) => t.opened.push(url) },
  }
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'web-sw.js'), 'utf8'), { self })
  t.fire = async (type, event) => {
    let work
    on[type]({ ...event, waitUntil: (p) => { work = p } })
    await work
  }
  return t
}

test('the service worker shows a notice, and a tap opens its terminal', async () => {
  const t = worker()
  await t.fire('push', { data: { json: () => ({ title: 'Finished: make', body: 'Took 1 min.', host: 'm-1', session: 's-1', tag: 'c1' }) } })
  assert.equal(t.shown[0].title, 'Finished: make')
  await t.fire('push', { data: null })
  assert.equal(t.shown[1].title, 'Eloterm', 'browsers require something to be shown')
  const tap = (data) => ({ notification: { close() {}, data } })
  await t.fire('notificationclick', tap({ host: 'm-1', session: 's-1' }))
  await t.fire('notificationclick', tap({ host: 'm-1" onx', session: '../x' }))
  assert.deepEqual(t.opened, ['./#open=m-1.s-1', './'])
  const open = worker({ page: true })
  await open.fire('notificationclick', tap({ host: 'm-1', session: 'agents' }))
  assert.deepEqual([open.opened.length, open.posted[0].open], [0, 'm-1.agents'])
})

test('a device turns notices on and off for itself, and an ended subscription is forgotten', async () => {
  const t = setup({ window: false })
  const { subscription } = phone()
  await assert.rejects(t.notices.handle('stranger', { t: 'push:subscribe', subscription }), /not allowed/)
  await t.notices.handle('tablet', { t: 'push:subscribe', subscription })
  assert.equal((await t.notices.handle('tablet', { t: 'push:status' })).on, true)
  await t.notices.handle('tablet', { t: 'push:test' })
  assert.equal(t.sent.at(-1).title, 'Notifications work')
  await t.notices.handle('tablet', { t: 'push:unsubscribe' })
  assert.equal((await t.notices.handle('tablet', { t: 'push:status' })).on, false)
  t.result = 'gone'
  ended(t)
  await new Promise(setImmediate)
  assert.equal(t.config.approved[0].push, undefined)
  t.config.enabled = false
  assert.deepEqual(t.notices.devices(), [])
})

test('idle time: GNOME is asked first, Electron where it does not answer', async () => {
  const powerMonitor = { getSystemIdleTime: () => 7, getSystemIdleState: () => 'active' }
  const gnome = (name) => Promise.resolve(name.includes('Mutter') ? '(uint64 37331,)' : name.includes('gnome') ? '(true,)' : null)
  assert.deepEqual(await idle({ platform: 'linux', call: gnome, powerMonitor }), { idleMs: 37331, locked: true })
  assert.deepEqual(await idle({ platform: 'linux', call: async () => null, powerMonitor }), { idleMs: 7000, locked: false })
  assert.deepEqual(await idle({ platform: 'darwin', powerMonitor }), { idleMs: 7000, locked: false })
})
