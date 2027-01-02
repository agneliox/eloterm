// Notices on this phone (RFC 0009). The browser makes the push address; the address and the keys to use it go to each of
// the person's machines through the end-to-end encrypted channel, never to the Eloterm server. One key pair, made here,
// signs for all of them, because a browser keeps a single subscription per site.
import { b64, unb64 } from './e2e'

type Vapid = { x: string; y: string; d: string }
const KEY = 'orbit.push'

export type PushSupport = 'ok' | 'install' | 'blocked' | 'unsupported'

export function pushSupport(): PushSupport {
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  // iPhones and iPads give notifications only to a site opened from the Home Screen
  if (apple && !window.matchMedia('(display-mode: standalone)').matches) return 'install'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported'
  return Notification.permission === 'denied' ? 'blocked' : 'ok'
}

async function registration() {
  await navigator.serviceWorker.register('web-sw.js')
  return navigator.serviceWorker.ready
}

async function keys(): Promise<Vapid> {
  const saved = localStorage.getItem(KEY)
  if (saved) return JSON.parse(saved)
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const { x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey)
  const vapid = { x: x!, y: y!, d: d! }
  localStorage.setItem(KEY, JSON.stringify(vapid))
  return vapid
}

// The browser retries its push service by itself, without end and without a word. An address that arrives after this gave
// up is kept by the browser, so the next try finds it.
const ANSWER_MS = 30000
function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: number | undefined
  const late = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("This browser's push service did not answer. Check the connection and try again.")), ANSWER_MS)
  })
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}

// What a machine needs to send notices here. Asks for permission when it was not given yet, so call it from a click.
export async function subscription() {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed for this site.')
  const reg = await registration()
  const fresh = !localStorage.getItem(KEY)
  const vapid = await keys()
  let sub = await reg.pushManager.getSubscription()
  // made with a key pair that is gone: no machine could use it
  if (sub && fresh) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await inTime(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array([4, ...unb64(vapid.x), ...unb64(vapid.y)]) }))
  const key = (name: PushEncryptionKeyName) => b64(new Uint8Array(sub.getKey(name)!))
  return { endpoint: sub.endpoint, p256dh: key('p256dh'), auth: key('auth'), vapid }
}

export async function currentEndpoint() {
  const reg = await navigator.serviceWorker?.getRegistration()
  return (await reg?.pushManager?.getSubscription())?.endpoint ?? null
}

// Signing out: no machine can reach this browser any more.
export async function forgetPush() {
  localStorage.removeItem(KEY)
  const reg = await navigator.serviceWorker?.getRegistration()
  await (await reg?.pushManager?.getSubscription())?.unsubscribe()
}
