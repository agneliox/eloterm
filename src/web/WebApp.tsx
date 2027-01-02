// The web client (RFC 0009 part B): sign in to the Eloterm service from any browser, pick one of your machines that is
// sharing its sessions, and open its terminals through the relay, end-to-end encrypted. The machine asks its owner to
// allow this browser the first time; both screens show fingerprints to compare. Scanning the machine's pairing QR code
// does both steps at once: it signs this browser in and lets it in, once.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, Unplug } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { darkTerminal, terminalFont } from '../theme'
import { b64, fingerprint, keyTag, loadIdentity, nonce, pairProof, pkceChallenge, random, sessionChannel } from './e2e'
import { AgentsView } from './Agents'
import { Notices } from './Notices'
import { forgetPush } from './push'
import { useAgents } from './useAgents'
import type { SessionInfo } from '../types'

type Host = { id: string; name: string }
type Pairing = { link: string; hostId: string; secret: string; hostKey: string }

// The pairing QR code opens /web/#pair=<link>.<machine>.<secret>.<tag of the machine's key> (RFC 0009). Read once, when the page
// loads, and taken out of the address bar at once, so it is not kept in history or shared by accident.
const PAIRING: Pairing | null = (() => {
  const match = /^#pair=([\w-]+)\.([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(location.hash)
  if (!location.hash.startsWith('#pair=')) return null
  history.replaceState(null, '', location.pathname + location.search)
  return match ? { link: match[1], hostId: match[2], secret: match[3], hostKey: match[4] } : null
})()

// A notice opens /web/#open=<machine>.<terminal> (RFC 0009); the same two ids arrive as a message when the page is open.
type Target = { host: string; session: string | null }
function parseTarget(text: string): Target | null {
  const match = /^([\w-]+)(?:\.([\w-]+))?$/.exec(text)
  return match && { host: match[1], session: match[2] ?? null }
}
const OPENED: Target | null = (() => {
  if (!location.hash.startsWith('#open=')) return null
  const target = parseTarget(location.hash.slice(6))
  history.replaceState(null, '', location.pathname + location.search)
  return target
})()

const AGENTS = 'agents' // stands where a terminal's id would: the list of agents (RFC 0008)

function deviceName() {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet'
  return `Browser (${navigator.platform || 'web'})`
}
type Connection = {
  request: <T = unknown>(message: Record<string, unknown>) => Promise<T>
  onEvent: (cb: (event: Record<string, unknown>) => void) => () => void
  close: () => void
}

const api = async <T,>(method: string, route: string, body?: unknown): Promise<T> => {
  const token = localStorage.getItem('orbit.token')
  const response = await fetch(route, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (response.status === 401) localStorage.removeItem('orbit.token')
  if (!response.ok) throw new Error(data.error || `The service answered ${response.status}.`)
  return data as T
}

async function startSignIn(provider: string) {
  const verifier = b64(random(32))
  const state = b64(random(16))
  sessionStorage.setItem('orbit.pkce', JSON.stringify({ verifier, state }))
  const query = new URLSearchParams({ provider, redirect_uri: `${location.origin}/web/`, code_challenge: await pkceChallenge(verifier), state })
  location.assign(`/auth/start?${query}`)
}

async function finishSignIn() {
  const params = new URLSearchParams(location.search)
  const code = params.get('code')
  if (!code) return
  history.replaceState(null, '', '/web/')
  const saved = JSON.parse(sessionStorage.getItem('orbit.pkce') || 'null')
  sessionStorage.removeItem('orbit.pkce')
  if (!saved || saved.state !== params.get('state')) throw new Error('The sign-in did not come back correctly. Try again.')
  const result = await api<{ token: string }>('POST', '/auth/token', { code, code_verifier: saved.verifier, device_name: `Browser (${navigator.platform || 'web'})` })
  localStorage.setItem('orbit.token', result.token)
}

// Opens an encrypted channel to a host through the relay.
async function connect(host: Host, onState: (state: { phase: string; hostFingerprint?: string; myFingerprint?: string; message?: string }) => void, pairing?: Pairing | null): Promise<Connection> {
  const identity = await loadIdentity()
  const myFingerprint = await fingerprint(identity.publicKey)
  const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/relay`)
  const listeners = new Set<(e: Record<string, unknown>) => void>()
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  let channel: Awaited<ReturnType<typeof sessionChannel>> | null = null
  let rid = 1
  const viewerNonce = nonce()

  return new Promise((resolve, reject) => {
    ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token: localStorage.getItem('orbit.token'), role: 'viewer', host: host.id }))
    ws.onclose = (e) => {
      onState({ phase: 'closed', message: e.reason || 'The connection closed.' })
      for (const p of pending.values()) p.reject(new Error('The connection closed.'))
      reject(new Error(e.reason || 'The connection closed.'))
    }
    ws.onmessage = async (event) => {
      const message = JSON.parse(event.data)
      if (message.t === 'ready') {
        const pair = pairing ? await pairProof(pairing.secret, identity.publicKey) : undefined
        ws.send(JSON.stringify({ t: 'data', payload: JSON.stringify({ t: 'hello', publicKey: identity.publicKey, nonce: viewerNonce, name: 'Browser', ...(pair ? { pair } : {}) }) }))
        return
      }
      if (message.t !== 'data') return
      const payload: string = message.payload
      if (payload.startsWith('e:')) {
        if (!channel) return
        const data = JSON.parse(await channel.decrypt(payload.slice(2)))
        if (data.t === 'reply') {
          const p = pending.get(data.rid)
          pending.delete(data.rid)
          if (data.ok) p?.resolve(data.result)
          else p?.reject(new Error(data.error))
        } else for (const l of listeners) l(data)
        return
      }
      const hello = JSON.parse(payload)
      // the QR code carried the machine's key: anything else answering is not the machine that showed it
      if (pairing && (hello.t === 'waiting' || hello.t === 'welcome') && (await keyTag(hello.publicKey)) !== pairing.hostKey) {
        onState({ phase: 'denied', message: 'This is not the computer whose QR code you scanned. Stopped, to be safe.' })
        ws.close()
        return
      }
      if (hello.t === 'waiting') {
        onState({ phase: 'waiting', hostFingerprint: await fingerprint(hello.publicKey), myFingerprint })
      } else if (hello.t === 'denied') {
        onState({ phase: 'denied', message: 'The machine did not allow this browser.' })
        ws.close()
      } else if (hello.t === 'welcome') {
        // the host's key is pinned after the first welcome; a different key means something is in the middle
        const pins = JSON.parse(localStorage.getItem('orbit.hostKeys') || '{}')
        // a key that came in the scanned QR code is trusted over an older pin
        if (pins[host.id] && pins[host.id] !== hello.publicKey && !pairing) {
          onState({ phase: 'denied', message: 'This machine\'s key changed since last time. Stopped, to be safe. Check the fingerprint on the machine.' })
          ws.close()
          return
        }
        pins[host.id] = hello.publicKey
        localStorage.setItem('orbit.hostKeys', JSON.stringify(pins))
        channel = await sessionChannel({ privateKey: identity.privateKey, theirPublicKey: hello.publicKey, hostNonce: hello.nonce, viewerNonce })
        onState({ phase: 'open', hostFingerprint: await fingerprint(hello.publicKey), myFingerprint })
        resolve({
          request: (m) => new Promise((res, rej) => {
            const id = rid++
            pending.set(id, { resolve: res as (v: unknown) => void, reject: rej })
            channel!.encrypt(JSON.stringify({ ...m, rid: id })).then((frame) => ws.send(JSON.stringify({ t: 'data', payload: `e:${frame}` })))
          }),
          onEvent: (cb) => { listeners.add(cb); return () => listeners.delete(cb) },
          close: () => ws.close(),
        })
      }
    }
  })
}

// Keys a phone keyboard lacks (RFC 0009): sent as the sequences a terminal keyboard would send.
const PHONE_KEYS: [string, string][] = [['Esc', '\x1b'], ['Tab', '\t'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['|', '|'], ['~', '~'], ['/', '/'], ['-', '-']]

// With Ctrl held on the key row, a letter becomes its control character (Ctrl+C is \x03).
function withCtrl(data: string) {
  const c = data.toUpperCase().charCodeAt(0)
  return data.length === 1 && c >= 64 && c <= 95 ? String.fromCharCode(c - 64) : data
}

function TerminalView({ connection, session }: { connection: Connection; session: SessionInfo }) {
  const ref = useRef<HTMLDivElement>(null)
  const [control, setControl] = useState<string | null>(session.controller)
  const [error, setError] = useState<string | null>(null)
  const [ctrl, setCtrl] = useState(false)
  const ctrlRef = useRef(false)
  const termRef = useRef<Terminal | null>(null)
  const send = useCallback((data: string) => {
    connection.request({ t: 'input', id: session.id, data }).catch((e: Error) => setError(e.message))
  }, [connection, session.id])

  useEffect(() => {
    const small = window.matchMedia('(max-width: 600px)').matches
    const term = new Terminal({ fontFamily: terminalFont, fontSize: small ? 12 : 13, theme: darkTerminal, cursorBlink: true, scrollback: 5000 })
    termRef.current = term
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(ref.current!)
    fit.fit()
    const off = connection.onEvent((e) => {
      if (e.t === 'data' && e.id === session.id) term.write(String(e.data))
      if (e.t === 'control' && e.id === session.id) setControl(e.controller ? String(e.controller) : null)
    })
    connection.request<{ snapshot: string }>({ t: 'attach', id: session.id }).then((r) => term.write(r.snapshot)).catch((e: Error) => setError(e.message))
    const input = term.onData((data) => {
      if (ctrlRef.current) {
        ctrlRef.current = false
        setCtrl(false)
        send(withCtrl(data))
      } else {
        send(data)
      }
    })
    const onResize = () => fit.fit()
    // the window, the phone keyboard opening or closing, and the notifications panel all change its box
    const watch = new ResizeObserver(onResize)
    watch.observe(ref.current!)
    return () => {
      off()
      input.dispose()
      watch.disconnect()
      connection.request({ t: 'detach', id: session.id }).catch(() => {})
      term.dispose()
    }
  }, [connection, session.id, send])

  const typingElsewhere = control && !control.startsWith('remote-')
  return (
    <div className="web-terminal">
      <div className="web-terminal-bar">
        <span className="web-session-name">{session.name}</span>
        <span className="web-session-cwd">{session.cwd}</span>
        {typingElsewhere && <button className="text-button" onClick={() => connection.request({ t: 'take', id: session.id }).then(() => setError(null))}>Take control</button>}
        {error && <span className="web-error">{error}</span>}
      </div>
      <div className="web-terminal-host" ref={ref} />
      <div className="web-keys" role="toolbar" aria-label="Terminal keys">
        <button className={ctrl ? 'active' : ''} aria-pressed={ctrl} onClick={() => { ctrlRef.current = !ctrl; setCtrl(!ctrl); termRef.current?.focus() }}>Ctrl</button>
        {PHONE_KEYS.map(([label, data]) => (
          <button key={label} onClick={() => { send(data); termRef.current?.focus() }}>{label}</button>
        ))}
      </div>
    </div>
  )
}

export function WebApp() {
  const [signedIn, setSignedIn] = useState(Boolean(localStorage.getItem('orbit.token')))
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([])
  const [hosts, setHosts] = useState<Host[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [connection, setConnection] = useState<Connection | null>(null)
  const [state, setState] = useState<{ phase: string; hostFingerprint?: string; myFingerprint?: string; message?: string } | null>(null)
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [machine, setMachine] = useState<Host | null>(null)
  const [notices, setNotices] = useState(false)
  const agents = useAgents(connection?.request ?? null, connection?.onEvent ?? null)

  useEffect(() => {
    finishSignIn().then(() => setSignedIn(Boolean(localStorage.getItem('orbit.token')))).catch((e: Error) => setError(e.message))
    api<{ id: string; name: string }[]>('GET', '/auth/providers').then(setProviders).catch(() => {})
  }, [])

  const loadHosts = useCallback(() => {
    api<Host[]>('GET', '/hosts').then(setHosts).catch((e: Error) => { setError(e.message); setSignedIn(Boolean(localStorage.getItem('orbit.token'))) })
  }, [])

  useEffect(() => {
    if (signedIn) void Promise.resolve().then(loadHosts)
  }, [signedIn, loadHosts])

  const open = useCallback(async (host: Host, pairing?: Pairing | null, session?: string | null) => {
    setError(null)
    try {
      const c = await connect(host, setState, pairing)
      setConnection(c)
      setMachine(host)
      const list = await c.request<SessionInfo[]>({ t: 'list' })
      setSessions(list)
      setActive(session === AGENTS ? AGENTS : (list.find((s) => s.id === session) ?? list[0])?.id ?? null)
      c.onEvent((e) => { if (e.t === 'sessions') setSessions(e.sessions as SessionInfo[]) })
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  // A notice was tapped: show its terminal, on the machine it came from.
  const show = useCallback((target: Target) => {
    if (connection && machine?.id === target.host) {
      if (target.session && (target.session === AGENTS || sessions.some((s) => s.id === target.session))) setActive(target.session)
      return
    }
    connection?.close()
    setConnection(null)
    api<Host[]>('GET', '/hosts').then((list) => {
      setHosts(list)
      const host = list.find((h) => h.id === target.host)
      if (host) return open(host, null, target.session)
      setError('That machine is not sharing its terminals now.')
    }).catch((e: Error) => setError(e.message))
  }, [connection, machine, sessions, open])

  const opened = useRef(false)
  useEffect(() => {
    if (!OPENED || !signedIn || opened.current) return
    opened.current = true
    void Promise.resolve(OPENED).then(show)
  }, [signedIn, show])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const target = typeof event.data?.open === 'string' ? parseTarget(event.data.open) : null
      if (target) show(target)
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage)
  }, [show])

  // Scanned the pairing QR code: sign in with its one-time link unless already in that account, then open the machine.
  const paired = useRef(false)
  useEffect(() => {
    if (!PAIRING || paired.current) return
    paired.current = true
    const pairing = PAIRING
    ;(async () => {
      let mine = localStorage.getItem('orbit.token') ? await api<Host[]>('GET', '/hosts').catch(() => null) : null
      if (!mine?.some((h) => h.id === pairing.hostId)) {
        const result = await api<{ token: string }>('POST', '/auth/device-link/redeem', { code: pairing.link, device_name: deviceName() })
        localStorage.setItem('orbit.token', result.token)
        mine = await api<Host[]>('GET', '/hosts')
      }
      setSignedIn(true)
      setHosts(mine)
      await open(mine.find((h) => h.id === pairing.hostId) ?? { id: pairing.hostId, name: 'your computer' }, pairing)
    })().catch((e: Error) => setError(e.message))
  }, [open])

  if (PAIRING && !connection && !error && state?.phase !== 'denied' && state?.phase !== 'closed') {
    return (
      <main className="web-center">
        <h1>Eloterm</h1>
        <p>Pairing with your computer from the QR code…</p>
      </main>
    )
  }

  if (!signedIn) {
    return (
      <main className="web-center">
        <h1>Eloterm</h1>
        <p>Sign in to open the terminals of your machines that share their sessions.</p>
        {providers.map((p) => <button key={p.id} className="text-button" onClick={() => startSignIn(p.id)}>Sign in with {p.name}</button>)}
        {error && <p className="web-error">{error}</p>}
      </main>
    )
  }

  if (!connection) {
    return (
      <main className="web-center">
        <h1>Your machines</h1>
        {hosts === null ? <p>Loading…</p> : hosts.length === 0 ? <p>No machine is sharing its sessions now. In Eloterm on that machine, open Account and turn on "Share running sessions".</p> : null}
        {hosts?.map((h) => <button key={h.id} className="text-button" onClick={() => open(h)}>{h.name}</button>)}
        {state?.phase === 'waiting' && (
          <div className="web-box">
            <p>Allow this browser on the machine (Account panel). Check that the fingerprints match:</p>
            <p>This browser: <code>{state.myFingerprint}</code><br />The machine: <code>{state.hostFingerprint}</code></p>
          </div>
        )}
        {(state?.phase === 'denied' || state?.phase === 'closed') && state.message && <p className="web-error">{state.message}</p>}
        {error && <p className="web-error">{error}</p>}
        <div className="web-row">
          <button className="text-button" onClick={loadHosts}>Refresh</button>
          <button className="text-button" onClick={() => forgetPush().catch(() => {}).then(() => api('POST', '/auth/signout')).finally(() => { localStorage.removeItem('orbit.token'); setSignedIn(false) })}>Sign out</button>
        </div>
      </main>
    )
  }

  const session = sessions.find((s) => s.id === active)
  const waiting = agents.listing?.agents.filter((a) => a.status === 'waiting').length ?? 0
  return (
    <main className="web-app">
      <nav className="web-tabs">
        <div className="web-tab-list">
          <button className={active === AGENTS ? 'active' : ''} onClick={() => setActive(AGENTS)}>Agents{waiting > 0 && <span className="web-count" aria-label={`${waiting} waiting for you`}>{waiting}</span>}</button>
          {sessions.map((s) => <button key={s.id} className={s.id === active ? 'active' : ''} onClick={() => setActive(s.id)}>{s.name}</button>)}
        </div>
        <span className="web-note">End-to-end encrypted · <code>{state?.hostFingerprint}</code></span>
        <button className="text-button web-action" aria-label="Notifications" title="Notifications" aria-expanded={notices} onClick={() => setNotices(!notices)}><Bell size={16} aria-hidden="true" /><span>Notifications</span></button>
        <button className="text-button web-action" aria-label="Disconnect" title="Disconnect" onClick={() => { connection.close(); setConnection(null); setSessions([]); setNotices(false) }}><Unplug size={16} aria-hidden="true" /><span>Disconnect</span></button>
      </nav>
      {notices && <Notices request={connection.request} machine={machine?.name ?? 'this machine'} onClose={() => setNotices(false)} />}
      {active === AGENTS ? <AgentsView {...agents} request={connection.request} machine={machine?.name ?? 'this machine'} sessions={sessions.map((s) => s.id)} onTerminal={setActive} /> : session ? <TerminalView key={session.id} connection={connection} session={session} /> : <p className="web-center">No shared sessions on this machine.</p>}
    </main>
  )
}
