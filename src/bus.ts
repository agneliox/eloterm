// One listener on the host's events, shared by every terminal pane and panel.
import type { HostEvent } from './types'

type Listener = (event: HostEvent) => void
const listeners = new Set<Listener>()
let started = false

export function onHostEvent(listener: Listener) {
  if (!started && window.eloterm) {
    started = true
    window.eloterm.host.onEvent((event) => {
      for (const l of listeners) l(event)
    })
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const eloterm = () => window.eloterm

// Electron wraps errors from the main process in "Error invoking remote method 'x': Error: …"; show only the message.
// Copies text through Electron's clipboard (the page's own clipboard API is refused in the desktop window, RFC 0003),
// or the browser's in the web client.
export function copyText(text: string) {
  const bridge = window.eloterm
  if (bridge?.clipboard) return bridge.clipboard.write({ text }).then(() => undefined)
  return navigator.clipboard.writeText(text)
}

export function errorText(error: unknown) {
  return String((error as Error)?.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

export function formatDuration(ms: number | null | undefined) {
  if (ms === null || ms === undefined) return ''
  if (ms < 1000) return `${ms} ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`
  const minutes = Math.floor(ms / 60000)
  if (minutes < 60) return `${minutes}m ${Math.round((ms % 60000) / 1000)}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function formatDate(ms: number) {
  const d = new Date(ms)
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()} ${time}`
}

export function shortPath(path: string | null | undefined, home?: string) {
  if (!path) return ''
  if (home && path.startsWith(home)) return `~${path.slice(home.length)}`
  return path
}
