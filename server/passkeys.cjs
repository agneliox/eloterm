// Passkeys (WebAuthn) for people who sign in without GitHub, Google, Microsoft, GitLab or Apple (RFC 0005). The browser
// and the person's authenticator (a phone, a security key, the computer's own) make a key pair for the Eloterm server's
// address; the server keeps only the public key and checks a signature over a fresh challenge at each sign-in. No
// password exists to steal or phish, and a passkey made for one address does not work on another.
//
// Only "none" attestation is asked for: Eloterm does not need to know the make of authenticator. Supported keys: ES256
// (P-256), EdDSA (Ed25519) and RS256.
const crypto = require('node:crypto')

// ---- a small CBOR reader, enough for WebAuthn (RFC 8949: integers, byte and text strings, arrays, maps, simple) ----
function decodeCbor(buffer) {
  let offset = 0
  const length = (info) => {
    if (info < 24) return info
    if (info === 24) return buffer.readUInt8(offset++)
    if (info === 25) { const v = buffer.readUInt16BE(offset); offset += 2; return v }
    if (info === 26) { const v = buffer.readUInt32BE(offset); offset += 4; return v }
    if (info === 27) { const v = Number(buffer.readBigUInt64BE(offset)); offset += 8; return v }
    throw new Error('Indefinite lengths are not used by WebAuthn.')
  }
  const item = () => {
    if (offset >= buffer.length) throw new Error('The data ended early.')
    const first = buffer.readUInt8(offset++)
    const major = first >> 5
    const info = first & 31
    switch (major) {
      case 0: return length(info)
      case 1: return -1 - length(info)
      case 2: { const n = length(info); const v = buffer.subarray(offset, offset + n); offset += n; return v }
      case 3: { const n = length(info); const v = buffer.subarray(offset, offset + n).toString('utf8'); offset += n; return v }
      case 4: { const n = length(info); return Array.from({ length: n }, item) }
      case 5: {
        const n = length(info)
        const map = new Map()
        for (let i = 0; i < n; i += 1) map.set(item(), item())
        return map
      }
      case 7:
        if (info === 20) return false
        if (info === 21) return true
        if (info === 22) return null
        throw new Error('Unsupported CBOR value.')
      default:
        throw new Error('Unsupported CBOR value.')
    }
  }
  const value = item()
  return { value, rest: buffer.subarray(offset) }
}

// authenticatorData: rpIdHash (32) · flags (1) · signCount (4) · [attested credential data] · [extensions]
function parseAuthData(data) {
  if (data.length < 37) throw new Error('The authenticator data is too short.')
  const flags = data[32]
  const out = {
    rpIdHash: data.subarray(0, 32),
    userPresent: Boolean(flags & 0x01),
    userVerified: Boolean(flags & 0x04),
    signCount: data.readUInt32BE(33),
  }
  if (flags & 0x40) {
    const idLength = data.readUInt16BE(53)
    out.credentialId = data.subarray(55, 55 + idLength)
    out.publicKey = decodeCbor(data.subarray(55 + idLength)).value
  }
  return out
}

// A COSE public key as a JWK node:crypto can use, with its algorithm.
function coseToJwk(cose) {
  const kty = cose.get(1)
  const alg = cose.get(3)
  if (kty === 2 && cose.get(-1) === 1 && alg === -7) return { alg, jwk: { kty: 'EC', crv: 'P-256', x: cose.get(-2).toString('base64url'), y: cose.get(-3).toString('base64url') } }
  if (kty === 1 && cose.get(-1) === 6 && alg === -8) return { alg, jwk: { kty: 'OKP', crv: 'Ed25519', x: cose.get(-2).toString('base64url') } }
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: cose.get(-1).toString('base64url'), e: cose.get(-2).toString('base64url') } }
  throw new Error('This kind of passkey is not supported. Use one that signs with P-256, Ed25519 or RSA.')
}

const b64 = (value) => Buffer.from(String(value || ''), 'base64url')

function checkClientData(clientDataJSON, { type, challenge, origin }) {
  let clientData
  try {
    clientData = JSON.parse(b64(clientDataJSON).toString('utf8'))
  } catch {
    throw new Error('The browser sent unreadable passkey data.')
  }
  if (clientData.type !== type) throw new Error('The passkey answer is of the wrong kind.')
  if (clientData.challenge !== challenge) throw new Error('The passkey answer is for another request.')
  if (clientData.origin !== origin) throw new Error('The passkey answer comes from another site.')
}

function checkAuthData(auth, rpId) {
  if (!crypto.timingSafeEqual(auth.rpIdHash, crypto.createHash('sha256').update(rpId).digest())) throw new Error('The passkey is for another site.')
  if (!auth.userPresent) throw new Error('The passkey was used without the person present.')
}

// Checks a new passkey (navigator.credentials.create) and returns what to keep.
function verifyRegistration(credential, { challenge, origin, rpId }) {
  const response = credential?.response || {}
  checkClientData(response.clientDataJSON, { type: 'webauthn.create', challenge, origin })
  const attestation = decodeCbor(b64(response.attestationObject)).value
  if (!(attestation instanceof Map) || !Buffer.isBuffer(attestation.get('authData'))) throw new Error('The passkey data is not readable.')
  const auth = parseAuthData(attestation.get('authData'))
  checkAuthData(auth, rpId)
  if (!auth.credentialId || !auth.publicKey) throw new Error('The passkey did not include its key.')
  const { alg, jwk } = coseToJwk(auth.publicKey)
  crypto.createPublicKey({ key: jwk, format: 'jwk' }) // refuses a malformed key now rather than at sign-in
  return { credentialId: auth.credentialId.toString('base64url'), publicKey: jwk, alg, signCount: auth.signCount }
}

// Checks a sign-in (navigator.credentials.get) against a stored passkey and returns its new signature counter.
function verifyAssertion(credential, stored, { challenge, origin, rpId }) {
  const response = credential?.response || {}
  checkClientData(response.clientDataJSON, { type: 'webauthn.get', challenge, origin })
  const authData = b64(response.authenticatorData)
  const auth = parseAuthData(authData)
  checkAuthData(auth, rpId)
  const signed = Buffer.concat([authData, crypto.createHash('sha256').update(b64(response.clientDataJSON)).digest()])
  const key = crypto.createPublicKey({ key: stored.publicKey, format: 'jwk' })
  const ok = stored.alg === -8
    ? crypto.verify(null, signed, key, b64(response.signature))
    : crypto.verify('sha256', signed, key, b64(response.signature))
  if (!ok) throw new Error('The passkey signature does not match.')
  // a counter that goes backwards means the passkey may have been copied
  if (auth.signCount !== 0 && stored.signCount !== 0 && auth.signCount <= stored.signCount) throw new Error('This passkey looks copied. Sign in another way and remove it.')
  return auth.signCount
}

module.exports = { decodeCbor, parseAuthData, coseToJwk, verifyRegistration, verifyAssertion }
