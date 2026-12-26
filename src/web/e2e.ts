// The browser side of live-session encryption (RFC 0009): the same algorithms as electron/lib/e2e.cjs (X25519 identity
// keys, HKDF-SHA256 with both sides' nonces, AES-256-GCM per direction, growing sequence numbers), using WebCrypto.
const enc = new TextEncoder()
const dec = new TextDecoder()

export const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export function unb64(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))
export const nonce = () => b64(random(16))

export type Identity = { privateKey: CryptoKey; publicKey: string }

// The browser's identity key, kept in localStorage (pinned by the host after approval).
export async function loadIdentity(): Promise<Identity> {
  const saved = localStorage.getItem('orbit.identity')
  if (saved) {
    const { privateKey, publicKey } = JSON.parse(saved)
    return { privateKey: await crypto.subtle.importKey('pkcs8', unb64(privateKey), { name: 'X25519' }, false, ['deriveBits']), publicKey }
  }
  const pair = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair
  const publicKey = b64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  const privateKey = b64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)))
  localStorage.setItem('orbit.identity', JSON.stringify({ privateKey, publicKey }))
  return { privateKey: pair.privateKey, publicKey }
}

export async function fingerprint(publicKey: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', unb64(publicKey)))
  const hex = [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
  return hex.match(/.{4}/g)!.join(' ')
}

export async function sessionChannel(o: { privateKey: CryptoKey; theirPublicKey: string; hostNonce: string; viewerNonce: string }) {
  const theirs = await crypto.subtle.importKey('raw', unb64(o.theirPublicKey), { name: 'X25519' }, false, [])
  const shared = await crypto.subtle.deriveBits({ name: 'X25519', public: theirs }, o.privateKey, 256)
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const salt = new Uint8Array([...unb64(o.hostNonce), ...unb64(o.viewerNonce)])
  const derive = (info: string) => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const receiveKey = await derive('orbit host to viewer v1')
  const sendKey = await derive('orbit viewer to host v1')
  let sendSeq = 0
  let receiveSeq = -1
  let sending: Promise<unknown> = Promise.resolve()
  let receiving: Promise<unknown> = Promise.resolve()
  const ivFor = (seq: number) => {
    const iv = new Uint8Array(12)
    new DataView(iv.buffer).setBigUint64(4, BigInt(seq))
    return iv
  }
  return {
    encrypt(text: string): Promise<string> {
      const seq = sendSeq++
      const result = sending.then(async () => {
        const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivFor(seq) }, sendKey, enc.encode(text))
        return `${seq}.${b64(new Uint8Array(data))}`
      })
      sending = result.catch(() => {})
      return result
    },
    decrypt(frame: string): Promise<string> {
      const result = receiving.then(async () => {
        const [seqText, body] = frame.split('.')
        const seq = Number(seqText)
        if (!Number.isSafeInteger(seq) || seq <= receiveSeq) throw new Error('A frame was replayed or out of order.')
        const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivFor(seq) }, receiveKey, unb64(body))
        receiveSeq = seq
        return dec.decode(data)
      })
      receiving = result.catch(() => {})
      return result
    },
  }
}

export async function pkceChallenge(verifier: string) {
  return b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier))))
}

// 128 bits of the SHA-256 of a public key: how the pairing QR code names the machine's key (keyTag in
// electron/host/remote.cjs).
export async function keyTag(publicKey: string) {
  return b64(new Uint8Array(await crypto.subtle.digest('SHA-256', unb64(publicKey))).slice(0, 16))
}

// The proof that this browser scanned the pairing QR code (RFC 0009): an HMAC of its public key under the QR's secret,
// the same as pairProof in electron/host/remote.cjs.
export async function pairProof(secret: string, publicKey: string) {
  const key = await crypto.subtle.importKey('raw', unb64(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`orbit-pair\n${publicKey}`))))
}
