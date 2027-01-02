// Account, sync and live sessions (RFC 0005, RFC 0009). Signing in is optional; it opens the system browser or shows a
// device code. Sync is end-to-end encrypted: the recovery key is shown once and never sent anywhere. Sharing live
// sessions asks on this machine before another device can attach, after comparing fingerprints, or lets in once the
// device that scans the pairing QR code shown here.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, Laptop, LogOut, RefreshCw } from 'lucide-react'
import { errorText, onHostEvent, eloterm, copyText } from '../bus'
import { QrCode } from './QrCode'
import type { AccountStatus, DeviceInfo, MachineState, RemoteStatus, Settings, SyncStatus } from '../types'

type Props = { settings: Settings }

const KIND_LABELS: Record<keyof Settings['sync']['kinds'], string> = {
  settings: 'Settings and themes',
  history: 'Command history',
  workspaces: 'Saved workspaces',
  runbooks: 'Runbooks',
  ai: 'AI conversations',
  skills: 'Personal skills',
}

function when(ms: number | null | undefined) {
  if (!ms) return 'never'
  const minutes = Math.round((Date.now() - ms) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return new Date(ms).toLocaleString()
}

export function AccountPanel({ settings }: Props) {
  const bridge = eloterm()!
  const [status, setStatus] = useState<AccountStatus | null>(null)
  const [providers, setProviders] = useState<{ id: string; name: string }[] | null>(null)
  const [devices, setDevices] = useState<DeviceInfo[]>([])
  const [sync, setSync] = useState<SyncStatus | null>(null)
  const [remote, setRemote] = useState<RemoteStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [deviceCode, setDeviceCode] = useState<{ userCode: string; verificationUri: string } | null>(null)
  const [browserUrl, setBrowserUrl] = useState<string | null>(null)
  const [recovery, setRecovery] = useState<string | null>(null)
  const [pairingCode, setPairingCode] = useState<string | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [others, setOthers] = useState<{ id: string; name: string }[]>([])
  const [machines, setMachines] = useState<MachineState[]>([])
  const [qr, setQr] = useState<{ url: string; expiresAt: number; startedAt: number } | null>(null)

  const load = useCallback(async () => {
    const s = await bridge.account.status()
    setStatus(s)
    bridge.account.providers().then(setProviders).catch((e: Error) => { setProviders([]); setError(errorText(e)) })
    bridge.sync.status().then(setSync).catch(() => {})
    bridge.sync.remoteStatus().then(setRemote).catch(() => {})
    if (s.signedIn) bridge.account.devices().then(setDevices).catch(() => {})
    if (s.signedIn) bridge.machines.list().then(setOthers).catch(() => setOthers([]))
    bridge.machines.status().then(setMachines).catch(() => {})
  }, [bridge])

  useEffect(() => {
    void Promise.resolve().then(load)
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [load])

  useEffect(() => bridge.account.onEvent((e) => {
    if (e.type === 'device-code' && e.userCode && e.verificationUri) setDeviceCode({ userCode: e.userCode, verificationUri: e.verificationUri })
    if (e.type === 'browser' && e.url) setBrowserUrl(e.url)
    if (e.type === 'signed-in' || e.type === 'signed-out') {
      setDeviceCode(null)
      setBrowserUrl(null)
      load()
    }
  }), [bridge, load])

  useEffect(() => bridge.sync.onEvent((e) => {
    if (e.type === 'status' && e.status) setSync(e.status)
    if (e.type === 'remote' && e.remote) setRemote(e.remote)
  }), [bridge])

  // a device that just asked to open these terminals is scrolled into view, once (RFC 0009)
  const askingIds = (remote?.pending ?? []).map((p) => p.id).join(' ')
  const shownAsking = useRef('')
  useEffect(() => {
    const fresh = askingIds.split(' ').find((id) => id && !shownAsking.current.split(' ').includes(id))
    shownAsking.current = askingIds
    if (fresh) document.querySelector(`[data-asking="${CSS.escape(fresh)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [askingIds])

  useEffect(() => onHostEvent((e) => {
    if (e.t === 'machines') setMachines(e.machines)
  }), [])

  // the pairing QR code (RFC 0009): done when the host reports a device that came in with it, over when it expires
  const joined = qr && remote?.paired && remote.paired.at >= qr.startedAt ? remote.paired : null
  const qrLeft = qr ? Math.max(0, qr.expiresAt - now) : 0
  useEffect(() => {
    if (!qr || joined) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [qr, joined])

  // a new QR code is scrolled into view once; the countdown does not scroll the panel again
  const qrStarted = qr?.startedAt
  useEffect(() => {
    if (qrStarted) document.querySelector('.account-panel .pairing')?.scrollIntoView({ block: 'nearest' })
  }, [qrStarted])

  const act = async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(label)
    setError(null)
    try {
      return await fn()
    } catch (e) {
      setError(errorText(e))
      return undefined
    } finally {
      setBusy(null)
    }
  }

  const signedIn = Boolean(status?.signedIn)
  const linked = new Set(status?.providers ?? [])

  return (
    <aside className="side-panel account-panel">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">Account</span>
          <h2>{signedIn ? status?.account?.name ?? 'Signed in' : 'Not signed in'}</h2>
        </div>
        <button className="icon-button" title="Refresh" aria-label="Refresh" onClick={() => load()}><RefreshCw size={14} /></button>
      </div>
      {error && <p className="panel-error" style={{ padding: '0 16px' }}>{error}</p>}

      {!signedIn && (
        <section className="panel-section">
          <p className="setting-note">Signing in is optional. It adds sync and opening your terminals from other devices. Server: {status?.server}</p>
          <div className="button-column">
            {(providers ?? []).map((p) => (
              <button key={p.id} className="text-button" disabled={Boolean(busy)} onClick={() => act('sign-in', () => bridge.account.signIn(p.id)).then(() => load())}>
                Sign in with {p.name}
              </button>
            ))}
            <button className="text-button" disabled={Boolean(busy) || !providers?.length} onClick={() => act('code', () => bridge.account.signInWithCode()).then(() => load())}>
              Sign in with a code
            </button>
          </div>
          {providers && providers.length === 0 && <p className="setting-note">The Eloterm service at {status?.server} offers no sign-in, or cannot be reached.</p>}
          {busy === 'sign-in' && (
            <p className="setting-note">
              Continue in your browser.{browserUrl && <> If it did not open, <button className="link-button" onClick={() => copyText(browserUrl)}>copy the link</button>.</>}
            </p>
          )}
          {deviceCode && (
            <div className="device-code">
              <p>On any device, open <strong>{deviceCode.verificationUri}</strong> and enter:</p>
              <code className="big-code">{deviceCode.userCode}</code>
              <p className="setting-note">Or scan it with your phone's camera; the code is filled in for you:</p>
              <QrCode text={`${deviceCode.verificationUri}?code=${encodeURIComponent(deviceCode.userCode)}`} label={`QR code for ${deviceCode.verificationUri}`} />
              <button className="text-button" onClick={() => bridge.app.openExternal(`${deviceCode.verificationUri}?code=${deviceCode.userCode}`)}>Open here instead</button>
            </div>
          )}
        </section>
      )}

      {signedIn && status && (
        <>
          <section className="panel-section">
            <h3>Sign-in</h3>
            {status.account?.email && <p className="setting-note">{status.account.email}</p>}
            {[...linked].map((p) => (
              <div className="setting-row" key={p}>
                <span>{providers?.find((x) => x.id === p)?.name ?? p}</span>
                <button className="text-button" disabled={linked.size < 2 || Boolean(busy)} title={linked.size < 2 ? 'Link another provider first' : undefined} onClick={() => act('unlink', () => bridge.account.unlink(p)).then((s) => s && setStatus(s))}>Unlink</button>
              </div>
            ))}
            <div className="button-column">
              {(providers ?? []).filter((p) => !linked.has(p.id)).map((p) => (
                <button key={p.id} className="text-button" disabled={Boolean(busy)} onClick={() => act('link', () => bridge.account.link(p.id)).then((s) => s && setStatus(s))}>Link {p.name}</button>
              ))}
            </div>
          </section>

          <section className="panel-section">
            <h3>Signed-in devices</h3>
            {devices.map((d) => (
              <div className="setting-row" key={d.id}>
                <span><Laptop size={13} /> {d.name}{d.current ? ' (this device)' : ''}<br /><small className="setting-note">{d.online ? 'online' : `seen ${when(d.lastSeenAt)}`}</small></span>
                <button className="text-button" onClick={() => act('revoke', () => bridge.account.revokeDevice(d.id)).then(() => load())}>Sign out</button>
              </div>
            ))}
          </section>

          <section className="panel-section">
            <h3>Sync</h3>
            <label className="check">
              <input type="checkbox" checked={settings.sync.enabled} disabled={Boolean(busy)} onChange={(e) => act('sync', async () => {
                if (e.target.checked) {
                  const result = await bridge.sync.enable()
                  setSync(result.status)
                  if (result.recoveryKey) setRecovery(result.recoveryKey)
                } else setSync(await bridge.sync.disable())
              })} /> Sync this device, end-to-end encrypted
            </label>
            {settings.sync.enabled && (
              <>
                {(Object.keys(KIND_LABELS) as (keyof Settings['sync']['kinds'])[]).map((k) => (
                  <label className="check sub" key={k}>
                    <input type="checkbox" checked={settings.sync.kinds[k]} onChange={(e) => bridge.settings.update({ sync: { kinds: { [k]: e.target.checked } } })} /> {KIND_LABELS[k]}
                  </label>
                ))}
                <p className="setting-note" data-now={now}>
                  Last sync {when(sync?.lastSyncAt)}{sync?.pending ? ` · ${sync.pending} to send` : ''}. Keys, tokens and passwords never sync.
                </p>
                {sync?.error && <p className="panel-error">{sync.error}</p>}
                <div className="row-actions">
                  <button className="text-button" disabled={Boolean(busy) || !sync?.hasKey} onClick={() => act('now', () => bridge.sync.now()).then((s) => s && setSync(s))}>Sync now</button>
                  {sync?.hasKey && <button className="text-button" onClick={() => act('key', () => bridge.sync.recoveryKey()).then((k) => k && setRecovery(k))}>Show recovery key</button>}
                  {sync?.hasKey && <button className="text-button" onClick={() => act('pair', () => bridge.sync.createPairingCode()).then((c) => c && setPairingCode(c))}>Add a device</button>}
                </div>
                {!sync?.hasKey && (
                  <div className="key-entry">
                    <p className="setting-note">Enter the recovery key, or a pairing code from a device that already syncs (Add a device).</p>
                    <input className="text-input" value={keyInput} placeholder="ELOTERM-… or XXXX-XXXX-XXXX" onChange={(e) => setKeyInput(e.target.value)} />
                    <button className="text-button" disabled={!keyInput.trim() || Boolean(busy)} onClick={() => act('use-key', async () => {
                      const text = keyInput.trim()
                      const s = /^(eloterm|orbit)-/i.test(text) ? await bridge.sync.useRecoveryKey(text) : await bridge.sync.usePairingCode(text)
                      setSync(s)
                      setKeyInput('')
                    })}>Use</button>
                  </div>
                )}
                {recovery && (
                  <div className="secret-box">
                    <p><strong>Recovery key.</strong> Keep it somewhere safe (a password manager). Without it and without your devices, synced data cannot be read, by anyone.</p>
                    <code>{recovery}</code>
                    <div className="row-actions">
                      <button className="text-button" onClick={() => copyText(recovery)}><Copy size={12} /> Copy</button>
                      <button className="text-button" onClick={() => setRecovery(null)}>Hide</button>
                    </div>
                  </div>
                )}
                {pairingCode && (
                  <div className="secret-box">
                    <p>On the new device, sign in, turn on sync and enter this code within 10 minutes:</p>
                    <code className="big-code">{pairingCode}</code>
                    <button className="text-button" onClick={() => setPairingCode(null)}>Done</button>
                  </div>
                )}
              </>
            )}
          </section>

          <section className="panel-section">
            <h3>Your other machines</h3>
            {others.length === 0 && <p className="setting-note">No other machine of yours is sharing its terminals now. Turn on sharing below on that machine.</p>}
            {others.map((m) => {
              const state = machines.find((s) => s.id === m.id)
              const open = state && state.phase !== 'closed' && state.phase !== 'denied'
              return (
                <div className="setting-row machine-row" key={m.id}>
                  <span>
                    <Laptop size={12} /> {m.name}
                    {state?.phase === 'open' && <small className="setting-note"><br />{state.sessions} {state.sessions === 1 ? 'terminal' : 'terminals'} open as tabs</small>}
                    {state?.phase === 'connecting' && <small className="setting-note"><br />Connecting…</small>}
                    {state?.phase === 'waiting' && (
                      <small className="setting-note"><br />Waiting for {m.name} to allow this machine. Check that it shows <code>{state.myFingerprint}</code>; its own fingerprint is <code>{state.theirFingerprint}</code>.</small>
                    )}
                    {(state?.phase === 'denied' || state?.phase === 'closed') && state.message && <small className="panel-error"><br />{state.message}</small>}
                  </span>
                  {open
                    ? <button className="text-button" onClick={() => act('close-machine', () => bridge.machines.close(m.id)).then((r) => r && setMachines(r))}>Disconnect</button>
                    : <button className="text-button primary" disabled={Boolean(busy)} onClick={() => act('open-machine', () => bridge.machines.open(m))}>Open</button>}
                </div>
              )
            })}
          </section>

          <section className="panel-section">
            <h3>Open these terminals from other devices</h3>
            <label className="check">
              <input type="checkbox" checked={Boolean(remote?.enabled)} disabled={Boolean(busy)} onChange={(e) => act('remote', () => bridge.sync.setRemote(e.target.checked)).then((r) => r && setRemote(r))} /> Share running sessions through the Eloterm relay
            </label>
            {remote?.enabled && (
              <>
                <p className="setting-note">
                  {remote.connected ? 'Connected.' : remote.error ?? 'Connecting…'} Private tabs are never shared. Open from a browser at <strong>{status.server}/web/</strong>.
                  {remote.fingerprint && <><br />This device's fingerprint: <code>{remote.fingerprint}</code></>}
                </p>
                {remote.connected && !qr && (
                  <button className="text-button" disabled={Boolean(busy)} onClick={() => act('pair', () => bridge.sync.pairDevice()).then((r) => { if (r) { setNow(Date.now()); setQr({ ...r, startedAt: Date.now() }) } })}>
                    Pair a phone with a QR code
                  </button>
                )}
                {qr && (
                  <div className="pairing" aria-live="polite">
                    {joined ? (
                      <>
                        <p><strong>{joined.name}</strong> joined your account and can open these terminals. Remove it below at any time.</p>
                        <button className="text-button" onClick={() => setQr(null)}>Done</button>
                      </>
                    ) : qrLeft > 0 ? (
                      <>
                        <p className="setting-note">Scan with your phone's camera. It signs the phone in to your account and opens these terminals, without a passkey or the Allow step. Works once; show it only to your own phone.</p>
                        <QrCode text={qr.url} label="QR code to pair a phone" />
                        <p className="setting-note">Expires in {Math.floor(qrLeft / 60000)}:{String(Math.floor((qrLeft % 60000) / 1000)).padStart(2, '0')}</p>
                        <button className="text-button" onClick={() => act('cancel-pair', () => bridge.sync.cancelPairing()).then((r) => { if (r) setRemote(r); setQr(null) })}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <p className="setting-note">The QR code expired.</p>
                        <button className="text-button" onClick={() => { bridge.sync.cancelPairing().catch(() => {}); setQr(null) }}>Close</button>
                      </>
                    )}
                  </div>
                )}
                <label className="check">
                  <input type="checkbox" checked={Boolean(remote.agents)} disabled={Boolean(busy)} onChange={(e) => act('agent-control', () => bridge.sync.setAgentControl(e.target.checked)).then((r) => r && setRemote(r))} /> Let the devices allowed below follow AI agents and answer them
                </label>
                <p className="setting-note">They can see what an agent does, allow or skip a step, and stop it. They cannot start one. Keep this window open: agents run in it.</p>
                {remote.pending.map((p) => (
                  <div className="agent-approval" key={p.id} data-asking={p.id}>
                    <p className="panel-kicker">{p.keyChanged ? 'Key changed: check carefully' : 'Wants to open your terminals'}</p>
                    <p><strong>{p.name}</strong><br /><span className="setting-note">Fingerprint shown on that device: <code>{p.fingerprint}</code></span></p>
                    <div className="row-actions">
                      <button className="text-button primary" onClick={() => act('approve', () => bridge.sync.approveViewer(p.id)).then((r) => r && setRemote(r))}>Allow</button>
                      <button className="text-button" onClick={() => act('deny', () => bridge.sync.denyViewer(p.id)).then((r) => r && setRemote(r))}>Deny</button>
                    </div>
                  </div>
                ))}
                {remote.viewers.map((v) => (
                  <div className="setting-row" key={v.id}>
                    <span>{v.name}{v.attached ? ' (attached now)' : ''}{v.notices ? ' · gets notifications' : ''}<br /><small className="setting-note"><code>{v.fingerprint}</code></small></span>
                    <button className="text-button" onClick={() => act('revoke-viewer', () => bridge.sync.revokeViewer(v.id)).then((r) => r && setRemote(r))}>Remove</button>
                  </div>
                ))}
              </>
            )}
          </section>

          <section className="panel-section">
            <div className="row-actions">
              <button className="text-button" onClick={() => act('sign-out', () => bridge.account.signOut()).then(() => load())}><LogOut size={12} /> Sign out</button>
              <button className="text-button danger" onClick={() => {
                if (window.confirm('Delete your Eloterm account and all synced data? This cannot be undone. Your terminals and local history stay on this device.')) {
                  act('delete', () => bridge.account.deleteAccount()).then(() => load())
                }
              }}>Delete account</button>
            </div>
          </section>
        </>
      )}
    </aside>
  )
}
