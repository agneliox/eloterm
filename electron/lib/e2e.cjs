// End-to-end encryption for sync and live sessions (RFC 0009, RFC 0010). Everything uses WebCrypto, so the web client
// (src/web/e2e.ts) runs the same algorithms in the browser.
//
// Sync: one random 256-bit sync key per account, kept in each device's keychain. Items are AES-256-GCM encrypted with
// the item's kind and id as additional data (so the server cannot swap items). A new device gets the key from the
// recovery key the person keeps, or from a pairing code shown on a device that has it: the code is stretched with
// scrypt into a lookup id and a wrapping key, so the server never learns either.
//
// Live sessions: each device has a long-term X25519 identity key. The shared secret of the two identity keys goes
// through HKDF-SHA256, salted with fresh nonces from both sides, into one AES-256-GCM key per direction for this
// connection. The host pins an approved viewer's key and the viewer pins the host's, after comparing fingerprints the
// first time, so a relay that swapped keys is caught. Frames carry a sequence number that must always grow (no
// replays); encryption and decryption run in order.
const crypto = require('node:crypto')

const { subtle } = crypto.webcrypto
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 32 symbols, no 0/O or 1/I
const enc = new TextEncoder()
const dec = new TextDecoder()

const b64 = (bytes) => Buffer.from(bytes).toString('base64url')
const unb64 = (text) => new Uint8Array(Buffer.from(String(text), 'base64url'))

function toCode(bytes, groups) {
  let bits = ''
  for (const b of bytes) bits += b.toString(2).padStart(8, '0')
  let out = ''
  for (let i = 0; i + 5 <= bits.length; i += 5) out += ALPHABET[parseInt(bits.slice(i, i + 5), 2)]
  return out.match(new RegExp(`.{1,${groups}}`, 'g')).join('-')
}

function fromCode(code, length) {
  const clean = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(ELOTERM|ORBIT)/, '') // keys made before the rename say ORBIT
  let bits = ''
  for (const c of clean) {
    const v = ALPHABET.indexOf(c)
    if (v < 0) throw new Error('The key has a character that is not used in Eloterm keys.')
    bits += v.toString(2).padStart(5, '0')
  }
  const bytes = new Uint8Array(length)
  if (bits.length < length * 8) throw new Error('The key is too short.')
  for (let i = 0; i < length; i++) bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2)
  return bytes
}

// ---- sync ----

function newSyncKey() {
  return crypto.randomBytes(32)
}

// 32 bytes as 52 symbols plus a checksum symbol, grouped in fours: ELOTERM-XXXX-XXXX-…
function recoveryKey(key) {
  const check = crypto.createHash('sha256').update(key).digest()[0]
  return `ELOTERM-${toCode(Buffer.concat([Buffer.from(key), Buffer.from([check, 0])]), 4)}`
}

function parseRecoveryKey(text) {
  const bytes = fromCode(text, 33)
  const key = Buffer.from(bytes.slice(0, 32))
  if (crypto.createHash('sha256').update(key).digest()[0] !== bytes[32]) throw new Error('That recovery key is not right. Check it for typos.')
  return key
}

async function aesKey(raw) {
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function seal(rawKey, plaintext, aad) {
  const iv = crypto.randomBytes(12)
  const key = await aesKey(rawKey)
  const data = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(plaintext))
  return b64(Buffer.concat([iv, Buffer.from(data)]))
}

async function open(rawKey, blob, aad) {
  const bytes = unb64(blob)
  const key = await aesKey(rawKey)
  try {
    const data = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc.encode(aad) }, key, bytes.slice(12))
    return dec.decode(data)
  } catch {
    throw new Error('Could not decrypt: wrong sync key, or the data was changed.')
  }
}

// ---- pairing codes ----

function newPairingCode() {
  return toCode(crypto.randomBytes(8), 4).slice(0, 14) // 12 symbols, 60 bits, as XXXX-XXXX-XXXX
}

function stretch(code, purpose) {
  const clean = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')
  return crypto.scryptSync(clean, `orbit-pairing-${purpose}`, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
}

function pairingId(code) {
  return stretch(code, 'id').toString('hex')
}

async function wrapForPairing(code, syncKey) {
  return seal(stretch(code, 'key'), b64(syncKey), 'pairing')
}

async function unwrapPairing(code, blob) {
  return Buffer.from(unb64(await open(stretch(code, 'key'), blob, 'pairing')))
}

// ---- live sessions ----

async function newSessionKeys() {
  const pair = await subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])
  const pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey))
  return { privateKey: pair.privateKey, publicKey: b64(pub) }
}

// An identity key as text (to keep in a 0600 file or browser storage) and back.
async function exportIdentity(keys) {
  return { privateKey: b64(new Uint8Array(await subtle.exportKey('pkcs8', keys.privateKey))), publicKey: keys.publicKey }
}

async function importIdentity(saved) {
  const privateKey = await subtle.importKey('pkcs8', unb64(saved.privateKey), { name: 'X25519' }, false, ['deriveBits'])
  return { privateKey, publicKey: saved.publicKey }
}

function fingerprint(publicKey) {
  const digest = crypto.createHash('sha256').update(unb64(publicKey)).digest('hex').slice(0, 16).toUpperCase()
  return digest.match(/.{4}/g).join(' ')
}

// role: 'host' or 'viewer'. Returns a channel with encrypt(text) and decrypt(frame).
async function sessionChannel({ privateKey, theirPublicKey, hostNonce, viewerNonce, role }) {
  const theirs = await subtle.importKey('raw', unb64(theirPublicKey), { name: 'X25519' }, false, [])
  const shared = await subtle.deriveBits({ name: 'X25519', public: theirs }, privateKey, 256)
  const base = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const salt = Buffer.concat([Buffer.from(unb64(hostNonce)), Buffer.from(unb64(viewerNonce))])
  const derive = (info) => subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const toViewer = await derive('orbit host to viewer v1')
  const toHost = await derive('orbit viewer to host v1')
  const sendKey = role === 'host' ? toViewer : toHost
  const receiveKey = role === 'host' ? toHost : toViewer
  let sendSeq = 0
  let receiveSeq = -1
  let sending = Promise.resolve()
  let receiving = Promise.resolve()
  const ivFor = (seq) => {
    const iv = new Uint8Array(12)
    new DataView(iv.buffer).setBigUint64(4, BigInt(seq))
    return iv
  }
  return {
    encrypt(text) {
      const seq = sendSeq++
      const result = sending.then(async () => {
        const data = await subtle.encrypt({ name: 'AES-GCM', iv: ivFor(seq) }, sendKey, enc.encode(text))
        return `${seq}.${b64(new Uint8Array(data))}`
      })
      sending = result.catch(() => {})
      return result
    },
    decrypt(frame) {
      const result = receiving.then(async () => {
        const [seqText, body] = String(frame).split('.')
        const seq = Number(seqText)
        if (!Number.isSafeInteger(seq) || seq <= receiveSeq) throw new Error('A frame was replayed or out of order.')
        const data = await subtle.decrypt({ name: 'AES-GCM', iv: ivFor(seq) }, receiveKey, unb64(body))
        receiveSeq = seq
        return dec.decode(data)
      })
      receiving = result.catch(() => {})
      return result
    },
  }
}

function nonce() {
  return b64(crypto.randomBytes(16))
}

module.exports = {
  newSyncKey, recoveryKey, parseRecoveryKey, seal, open,
  newPairingCode, pairingId, wrapForPairing, unwrapPairing,
  newSessionKeys, exportIdentity, importIdentity, fingerprint, sessionChannel, nonce, b64, unb64,
}
