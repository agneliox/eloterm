// Web Push from this computer straight to a phone's push service (RFC 0009), with no Eloterm server in between: the
// message is encrypted for the phone (RFC 8291, aes128gcm), so the push service passes on bytes it cannot read, and
// the request is signed with the phone's own key pair (VAPID, RFC 8292), which the phone hands to each of its machines.
const crypto = require('node:crypto')

const RECORD = 4096
const PAD = 512 // messages are padded to blocks, so their size says little about the command
const TTL_SECONDS = 12 * 3600
const CONTACT = 'https://github.com/agneliox/eloterm'

// The address comes from another device, so only the browsers' own push services are ever contacted.
const SERVICES = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/]
function knownService(endpoint) {
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && !url.port && !url.username && SERVICES.some((s) => s.test(url.hostname))
  } catch {
    return false
  }
}

const bytes = (text, length) => {
  const out = Buffer.from(String(text), 'base64url')
  if (out.length !== length) throw new Error('The browser sent a push address that is not valid.')
  return out
}

// Checks what a phone sent and keeps only the fields that are used.
function parseSubscription(input, allowed = knownService) {
  const endpoint = String(input?.endpoint ?? '')
  if (endpoint.length > 2000 || !allowed(endpoint)) throw new Error('This browser uses a push service Eloterm does not know.')
  const p256dh = bytes(input.p256dh, 65)
  const auth = bytes(input.auth, 16)
  const jwk = { kty: 'EC', crv: 'P-256' }
  for (const part of ['x', 'y', 'd']) jwk[part] = bytes(input.vapid?.[part], 32).toString('base64url')
  // both fail here rather than at the first notice if a key is not on the curve
  const probe = crypto.createECDH('prime256v1')
  probe.generateKeys()
  probe.computeSecret(p256dh)
  crypto.createPrivateKey({ key: jwk, format: 'jwk' })
  return { endpoint, p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url'), vapid: jwk }
}

const hkdf = (secret, salt, info, length) => Buffer.from(crypto.hkdfSync('sha256', secret, salt, info, length))

// `fixed` is the sender's key and salt, for checking against the example in RFC 8291.
function encrypt({ p256dh, auth }, plaintext, { pad = PAD, fixed } = {}) {
  const theirs = Buffer.from(p256dh, 'base64url')
  const sender = crypto.createECDH('prime256v1')
  if (fixed) sender.setPrivateKey(fixed.privateKey)
  else sender.generateKeys()
  const mine = sender.getPublicKey()
  const salt = fixed?.salt ?? crypto.randomBytes(16)
  const ikm = hkdf(sender.computeSecret(theirs), Buffer.from(auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32)
  const key = hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16)
  const nonce = hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12)
  const text = Buffer.from(plaintext)
  const body = Buffer.concat([text, Buffer.from([2])])
  const padded = pad ? Buffer.concat([body, Buffer.alloc((pad - (body.length % pad)) % pad)]) : body
  if (padded.length + 16 > RECORD) throw new Error('The notice is too long.')
  const cipher = crypto.createCipheriv('aes-128-gcm', key, nonce)
  const head = Buffer.alloc(5)
  head.writeUInt32BE(RECORD, 0)
  head[4] = mine.length
  return Buffer.concat([salt, head, mine, cipher.update(padded), cipher.final(), cipher.getAuthTag()])
}

function authorization(endpoint, vapid, now = Date.now()) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: CONTACT })}`
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: crypto.createPrivateKey({ key: vapid, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }).toString('base64url')
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(vapid.x, 'base64url'), Buffer.from(vapid.y, 'base64url')]).toString('base64url')
  return `vapid t=${unsigned}.${signature}, k=${publicKey}`
}

// 'sent', 'gone' (the phone unsubscribed) or throws with a reason.
async function sendPush(subscription, message, { urgency = 'normal' } = {}) {
  let response
  try {
    response = await fetch(subscription.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { authorization: authorization(subscription.endpoint, subscription.vapid), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(TTL_SECONDS), urgency },
      body: encrypt(subscription, JSON.stringify(message)),
    })
  } catch {
    throw new Error('The phone\'s push service could not be reached.')
  }
  if (response.status === 404 || response.status === 410) return 'gone'
  if (!response.ok) throw new Error(`The phone's push service refused the notice (${response.status}).`)
  return 'sent'
}

module.exports = { parseSubscription, knownService, encrypt, authorization, sendPush }
