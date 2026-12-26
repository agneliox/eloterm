// Past agents (RFC 0008): every agent's steps and approval decisions come from the log on this device. Pick one to read
// it again, replay it step by step, or run the same task again (a new agent, with today's approval rules).
import { useEffect, useState } from 'react'
import { ArrowLeft, Play, RotateCcw, Shield } from 'lucide-react'
import { eloterm, formatDate, shortPath } from '../bus'
import type { AgentRun } from '../types'

type Props = { home?: string; onRunAgain: (goal: string, cwd: string | null) => void }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const STATUS: Record<AgentRun['status'], string> = { done: 'finished', error: 'stopped with an error', unfinished: 'did not finish' }

export function AgentHistory({ home, onRunAgain }: Props) {
  const [runs, setRuns] = useState<AgentRun[]>([])
  const [open, setOpen] = useState<AgentRun | null>(null)
  const [shown, setShown] = useState<number | null>(null) // steps shown while replaying; null shows them all

  useEffect(() => {
    eloterm()?.ai.agentHistory().then(setRuns).catch(() => setRuns([]))
  }, [])

  useEffect(() => {
    if (shown === null || !open) return
    // one more step every 0.7 s; past the last one, everything shows again with the summary
    const timer = setTimeout(() => setShown((n) => (n === null || n >= open.steps.length ? null : n + 1)), 700)
    return () => clearTimeout(timer)
  }, [shown, open])

  if (open) {
    const steps = shown === null ? open.steps : open.steps.slice(0, shown)
    return (
      <div className="agent-log">
        <button className="text-button" onClick={() => { setOpen(null); setShown(null) }}><ArrowLeft size={12} /> Past agents</button>
        <p className="agent-goal">{open.goal}</p>
        <p className="setting-note">
          {formatDate(open.startedAt)} · {shortPath(open.cwd, home)} · {STATUS[open.status]}{open.mode ? ` · approval: ${open.mode}` : ''}
          {open.sandbox && <> · <Shield size={11} /> sandbox</>}
        </p>
        {steps.map((s, i) => (
          <div key={i} className={`agent-step ${s.kind}`}>
            {s.kind === 'command' ? <code>$ {s.text}</code>
              : s.kind === 'result' ? <pre className={s.exitCode === 0 ? '' : 'failed'}>{s.exitCode !== undefined && s.exitCode !== null ? `exit ${s.exitCode}\n` : ''}{s.text}</pre>
              : s.kind === 'asked' ? <p className="agent-tool">Asked to approve: <code>{s.text}</code>{s.reason ? ` (${s.reason})` : ''}</p>
              : s.kind === 'decision' ? <p className="agent-tool">You chose <strong>{s.decision}</strong></p>
              : s.kind === 'skipped' ? <p>Skipped: <code>{s.text}</code></p>
              : s.kind === 'tool' ? <p className="agent-tool">{s.text}</p>
              : <p className="agent-thought">{s.text}</p>}
          </div>
        ))}
        {shown === null && open.summary && <p className={open.status === 'error' ? 'panel-error' : 'agent-done'}>{open.summary}</p>}
        <div className="row-actions">
          <button className="text-button" onClick={() => setShown(0)} disabled={shown !== null}><Play size={12} /> Replay</button>
          <button className="text-button primary" onClick={() => onRunAgain(open.goal, open.cwd)}><RotateCcw size={12} /> Run again</button>
        </div>
      </div>
    )
  }

  if (!runs.length) return null
  return (
    <div className="agent-history">
      <p className="panel-kicker">Past agents</p>
      {runs.map((r) => (
        <button key={r.id} className="agent-run" onClick={() => setOpen(r)}>
          <span className="agent-run-goal">{r.goal}</span>
          <span className="history-meta">{formatDate(r.startedAt)} · {plural(r.steps.filter((s) => s.kind === 'command').length, 'command')} · {STATUS[r.status]}</span>
        </button>
      ))}
    </div>
  )
}
