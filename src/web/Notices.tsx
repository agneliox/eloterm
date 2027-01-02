// Turning notices on for this phone, per machine (RFC 0009).
import { useEffect, useState } from 'react'
import { currentEndpoint, pushSupport, subscription } from './push'

type Request = <T = unknown>(message: Record<string, unknown>) => Promise<T>
type State = 'checking' | 'on' | 'off' | 'old'

export function Notices({ request, machine, onClose }: { request: Request; machine: string; onClose: () => void }) {
  const [state, setState] = useState<State>('checking')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const support = pushSupport()

  useEffect(() => {
    request<{ on: boolean; endpoint: string | null }>({ t: 'push:status' })
      .then(async (s) => setState(s.on && s.endpoint === (await currentEndpoint()) ? 'on' : 'off'))
      .catch(() => setState('old')) // an Eloterm from before 0.1.14 does not know the question
  }, [request])

  const act = (run: () => Promise<string | null>) => {
    setBusy(true)
    setMessage(null)
    run().then((text) => setMessage(text ? { text } : null)).catch((e: Error) => setMessage({ text: e.message, error: true })).finally(() => setBusy(false))
  }
  const turnOn = () => act(async () => {
    await request({ t: 'push:subscribe', subscription: await subscription() })
    setState('on')
    return 'Notifications are on.'
  })
  const turnOff = () => act(async () => {
    await request({ t: 'push:unsubscribe' })
    setState('off')
    return 'Notifications are off.'
  })

  return (
    <section className="web-notices" aria-label="Notifications" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <h2>Notifications from {machine}</h2>
      {state === 'checking' ? <p>Checking…</p>
        : state === 'old' ? <p>Update Eloterm on {machine} to get notifications here.</p>
        : support === 'install' ? <p>On iPhone and iPad, first add this page to your Home Screen (Share, then Add to Home Screen). Open Eloterm from there, sign in again and turn notifications on.</p>
        : support === 'unsupported' ? <p>This browser cannot receive notifications.</p>
        : support === 'blocked' ? <p>Notifications are blocked for this site. Allow them in your browser's site settings, then reload the page.</p>
        : <p>This device tells you when a long command ends, or an agent you follow from here needs you, while nobody is using {machine}. The message is encrypted on {machine}; only this browser can read it. It appears on your lock screen if your phone shows notifications there. Private tabs never notify.</p>}
      {message && <p className={message.error ? 'web-error' : 'web-ok'} role="status">{message.text}</p>}
      <div className="web-row">
        {state === 'off' && support === 'ok' && <button className="text-button primary" disabled={busy} onClick={turnOn}>{busy ? 'Turning on…' : 'Turn on notifications'}</button>}
        {state === 'on' && <button className="text-button" disabled={busy} onClick={() => act(async () => { await request({ t: 'push:test' }); return 'Test sent. It should appear in a moment.' })}>Send a test</button>}
        {state === 'on' && <button className="text-button" disabled={busy} onClick={turnOff}>Turn off</button>}
        <button className="text-button" onClick={onClose}>Close</button>
      </div>
    </section>
  )
}
