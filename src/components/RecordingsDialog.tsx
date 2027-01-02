// Recordings of terminals (RFC 0015): the list, and a player that moves by time or by command. Nothing in a recording is
// run: its output is drawn again in a terminal that takes no keys.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Pause, Play, Trash2, X } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { ImageAddon } from '@xterm/addon-image'
import { eloterm, errorText, formatBytes, formatDate, formatDuration } from '../bus'
import { clock, indexAt, timeline } from '../recording'
import { fontStack, terminalTheme } from '../theme'
import type { Cast, Recording, TerminalAppearance } from '../types'

type Props = { appearance: TerminalAppearance; dark: boolean; onClose: () => void }

const SPEEDS = [1, 2, 4]

function Player({ cast, appearance, dark }: { cast: Cast; appearance: TerminalAppearance; dark: boolean }) {
  const line = useMemo(() => timeline(cast), [cast])
  const holder = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const next = useRef(0) // the event to play next
  const [moment, setMoment] = useState(0)
  const [played, setPlayed] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)

  const write = (to: number) => {
    const t = term.current
    if (!t) return
    let text = ''
    for (; next.current < to; next.current++) {
      const [, kind, data] = cast.events[next.current]
      if (kind === 'o') text += data
      else if (kind === 'r') {
        const [cols, rows] = data.split('x').map(Number)
        if (text) t.write(text)
        text = ''
        // a resize takes effect at once, so what came before it must be drawn first
        if (cols > 1 && rows > 0) t.write('', () => t.resize(Math.min(cols, 500), Math.min(rows, 200)))
      }
    }
    if (text) t.write(text)
    setPlayed(next.current)
  }

  const seek = (to: number, index = indexAt(line.times, to)) => {
    if (index < next.current) {
      next.current = 0
      // a reset sent as output takes its turn after what is still being drawn
      term.current?.write('\x1bc', () => term.current?.resize(cast.header.width || 80, cast.header.height || 24))
    }
    write(index)
    setMoment(to)
  }

  useEffect(() => {
    if (!holder.current) return
    const t = new Terminal({
      cols: cast.header.width || 80,
      rows: cast.header.height || 24,
      fontFamily: fontStack(appearance.fontFamily),
      fontSize: Math.min(appearance.fontSize, 12),
      theme: terminalTheme(appearance.scheme, dark),
      disableStdin: true,
      cursorBlink: false,
      scrollback: 5000,
      allowProposedApi: true,
    })
    t.loadAddon(new ImageAddon({ storageLimit: 32, enableSizeReports: false }))
    t.open(holder.current)
    term.current = t
    next.current = 0
    return () => {
      term.current = null
      t.dispose()
    }
    // drawn once for each recording
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cast])

  useEffect(() => {
    if (!playing) return
    let before = performance.now()
    let at = moment
    const timer = setInterval(() => {
      const now = performance.now()
      at = Math.min(line.length, at + ((now - before) / 1000) * speed)
      before = now
      write(indexAt(line.times, at))
      setMoment(at)
      if (at >= line.length) setPlaying(false)
    }, 50)
    return () => clearInterval(timer)
    // `moment` moves with the timer; a jump stops and starts it through `playing`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, line])

  const jump = (to: number, index?: number) => {
    setPlaying(false)
    seek(to, index)
  }
  const current = line.commands.findLast((c) => c.index <= played)

  return (
    <div className="player">
      <div className="player-main">
        <div className="player-screen" ref={holder} style={{ background: terminalTheme(appearance.scheme, dark).background }} />
        <div className="player-controls">
          <button className="text-button" onClick={() => { if (!playing && moment >= line.length) seek(0, 0); setPlaying(!playing) }}>
            {playing ? <Pause size={13} /> : <Play size={13} />} {playing ? 'Pause' : 'Play'}
          </button>
          <input type="range" min={0} max={line.length || 1} step={0.05} value={moment} aria-label="Position" aria-valuetext={`${clock(moment)} of ${clock(line.length)}`} onChange={(e) => jump(Number(e.target.value))} />
          <span className="history-meta">{clock(moment)} / {clock(line.length)}</span>
          <select value={speed} aria-label="Speed" onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </div>
      </div>
      <div className="player-commands">
        <h3>Commands</h3>
        {line.commands.length === 0 && <p className="panel-empty">No commands were marked. They need shell integration.</p>}
        {line.commands.map((c) => (
          <button key={c.index} className={c === current ? 'player-command active' : 'player-command'} aria-current={c === current || undefined} onClick={() => jump(c.at, c.index)}>
            <span className={`process-dot ${c.exitCode === null ? 'idle' : c.exitCode === 0 ? 'running' : 'failed'}`} />
            <code>{c.label || 'not recorded'}</code>
            <span className="history-meta">{c.exitCode ? `exit ${c.exitCode}` : clock(c.at)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function RecordingsDialog({ appearance, dark, onClose }: Props) {
  const [list, setList] = useState<Recording[] | null>(null)
  const [open, setOpen] = useState<{ info: Recording; cast: Cast } | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const dialog = useRef<HTMLDivElement>(null)

  const load = () => eloterm()?.recordings.list().then(setList).catch((e) => { setList([]); setError(errorText(e)) })
  useEffect(() => {
    void load()
  }, [])
  // also on the way between the list and a recording, whose button is gone, so Escape keeps working
  useEffect(() => dialog.current?.focus(), [open])

  const play = (info: Recording) => {
    setError(null)
    setDone(null)
    setLoading(info.id)
    eloterm()?.recordings.read(info.id).then((cast) => setOpen({ info, cast })).catch((e) => setError(errorText(e))).finally(() => setLoading(null))
  }
  const share = (info: Recording) => {
    setError(null)
    setDone(null)
    eloterm()?.recordings.export(info.id).then((r) => {
      if (r) setDone(`Saved ${r.file}. ${r.masked ? `${r.masked} ${r.masked === 1 ? 'secret was' : 'secrets were'} masked.` : 'No secrets were recognised.'} Watch it once before you share it.`)
    }).catch((e) => setError(errorText(e)))
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div ref={dialog} tabIndex={-1} className={open ? 'dialog recordings-dialog playing' : 'dialog recordings-dialog'} role="dialog" aria-modal="true" aria-label="Recordings" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { if (open) setOpen(null); else onClose() } }}>
        <div className="dialog-heading">
          {open && <button className="pane-action" aria-label="Back to the list" title="Back to the list" onClick={() => setOpen(null)}><ArrowLeft size={15} /></button>}
          <h2>{open ? `${open.info.title}, ${formatDate(open.info.startedAt)}` : 'Recordings'}</h2>
          {open && <button className="text-button small" onClick={() => share(open.info)}>Export a masked copy…</button>}
          <button className="pane-action" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        {error && <p className="panel-error" role="alert">{error}</p>}
        {done && <p className="setting-note" role="status">{done}</p>}
        {open ? <Player key={open.info.id} cast={open.cast} appearance={appearance} dark={dark} /> : (
          <>
            <div className="history-list">
              {list === null && <p className="panel-empty">Loading recordings…</p>}
              {list?.length === 0 && <p className="panel-empty">No recordings yet. Start one from Terminal → Start or Stop Recording.</p>}
              {list?.map((r) => (
                <div key={r.id} className="history-row workspace-row">
                  <span className="workspace-name">{r.title}</span>
                  <span className="history-meta">{formatDate(r.startedAt)} · {formatDuration(r.durationMs)} · {r.commands} {r.commands === 1 ? 'command' : 'commands'} · {formatBytes(r.size)}</span>
                  {confirmDelete === r.id ? (
                    <>
                      <button className="text-button small danger" onClick={() => eloterm()?.recordings.delete(r.id).then(() => { setConfirmDelete(null); void load() }).catch((e) => setError(errorText(e)))}>Delete</button>
                      <button className="text-button small" autoFocus onClick={() => setConfirmDelete(null)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <button className="text-button small" disabled={loading !== null} onClick={() => play(r)}>{loading === r.id ? 'Opening…' : 'Open'}</button>
                      <button className="text-button small" onClick={() => share(r)}>Export…</button>
                      <button className="pane-action" aria-label={`Delete ${r.title}`} title="Delete" onClick={() => setConfirmDelete(r.id)}><Trash2 size={13} /></button>
                    </>
                  )}
                </div>
              ))}
            </div>
            <p className="dialog-hint">Recordings hold what the terminal showed, secrets included, and stay on this computer. Export makes a copy with the secrets Eloterm recognises masked.</p>
          </>
        )}
      </div>
    </div>
  )
}
