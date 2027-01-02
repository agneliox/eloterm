// Runbooks (RFC 0014): named lists of commands, run one after another in the terminal in front, where the person sees
// each one. A run stops at the first command that fails. The panel stays mounted, so a run goes on behind other panels.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Circle, LoaderCircle, Pencil, Plus, Trash2, X } from 'lucide-react'
import { eloterm, errorText, formatDuration } from '../bus'
import { blanksIn, fill, stepsFrom } from '../runbook'
import type { Runbook } from '../types'

type Props = {
  sessionId: string | null
  terminal: string // the name of the terminal in front
  request: { id: string; key: number } | null // chosen in the command palette
  // asks first when the terminal is on a production host and the command is destructive (RFC 0003)
  allow: (sessionId: string, command: string) => Promise<boolean>
}

type Draft = { id?: string; name: string; text: string }
type Run = {
  book: Runbook
  sessionId: string
  terminal: string
  steps: string[]
  at: number
  state: 'running' | 'failed' | 'stopped' | 'done'
  results: { exitCode: number | null; durationMs: number; skipped?: boolean }[]
  error: string | null
}

const textOf = (steps: string[]) => steps.join('\n')
const count = (n: number) => `${n} ${n === 1 ? 'step' : 'steps'}`

export function RunbooksPanel({ sessionId, terminal, request, allow }: Props) {
  const [books, setBooks] = useState<Runbook[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [recent, setRecent] = useState<string[]>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [run, setRun] = useState<Run | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const stopped = useRef(false)

  useEffect(() => {
    const bridge = eloterm()
    if (!bridge) return
    bridge.runbooks.list().then(setBooks).catch((e) => { setBooks([]); setError(errorText(e)) })
    return bridge.runbooks.onChange(setBooks)
  }, [])

  const [taken, setTaken] = useState(0)
  if (request && request.key !== taken) {
    setTaken(request.key)
    if (run?.state !== 'running') setRun(null)
    setDraft(null)
    setChosen(request.id)
    setValues({})
  }

  const book = books?.find((b) => b.id === chosen) ?? null
  const blanks = useMemo(() => (book ? blanksIn(book.steps) : []), [book])
  const draftBlanks = useMemo(() => (draft ? blanksIn(stepsFrom(draft.text)) : []), [draft])

  const edit = (next: Draft) => {
    setError(null)
    setDraft(next)
    eloterm()?.history.search({ limit: 60 }).then((rows) => setRecent([...new Set(rows.flatMap((r) => (r.command ? [r.command] : [])))].slice(0, 15))).catch(() => setRecent([]))
  }

  const save = () => {
    if (!draft) return
    setError(null)
    eloterm()?.runbooks.save({ id: draft.id, name: draft.name, steps: stepsFrom(draft.text) }).then(() => setDraft(null)).catch((e) => setError(errorText(e)))
  }

  // Runs from one step on; each waits for the one before and only exit code 0 goes on.
  const go = async (start: Run, from: number) => {
    const bridge = eloterm()
    if (!bridge) return
    stopped.current = false
    let now: Run = { ...start, state: 'running', error: null, at: from, results: start.results.slice(0, from) }
    const show = (patch: Partial<Run>) => { now = { ...now, ...patch }; setRun(now) }
    show({})
    for (let i = from; i < now.steps.length; i++) {
      show({ at: i })
      try {
        if (!(await allow(now.sessionId, now.steps[i]))) return show({ state: 'stopped' })
        const result = await bridge.runbooks.runStep(now.sessionId, now.steps[i])
        show({ results: [...now.results, result] })
        if (stopped.current) return show({ state: 'stopped' })
        if (result.exitCode !== 0) return show({ state: 'failed' })
      } catch (e) {
        return show({ state: 'failed', error: errorText(e) })
      }
    }
    show({ state: 'done' })
  }

  const begin = () => {
    if (!book || !sessionId) return
    void go({ book, sessionId, terminal, steps: book.steps.map((s) => fill(s, values)), at: 0, state: 'running', results: [], error: null }, 0)
  }
  const skip = () => {
    if (!run) return
    const results = [...run.results.slice(0, run.at), { exitCode: null, durationMs: 0, skipped: true }]
    void go({ ...run, results }, run.at + 1)
  }
  const stop = () => {
    stopped.current = true
    if (run) eloterm()?.host.request({ t: 'input', id: run.sessionId, data: '\x03' }).catch(() => {})
  }

  return (
    <aside className="side-panel" aria-label="Runbooks">
      <div className="panel-heading">
        <h2>Runbooks</h2>
        {!draft && !book && !run && <button className="text-button small" onClick={() => edit({ name: '', text: '' })}><Plus size={12} /> New runbook</button>}
      </div>
      {error && <p className="panel-error" role="alert"><span>{error}</span><button className="pane-action" aria-label="Dismiss" onClick={() => setError(null)}><X size={12} /></button></p>}

      {run ? (
        <div className="panel-section runbook-run">
          <p className="runbook-name">{run.book.name}</p>
          <p className="setting-note" role="status">
            {run.state === 'running' && `Step ${run.at + 1} of ${run.steps.length} is running in ${run.terminal}.`}
            {run.state === 'done' && `Finished: ${count(run.steps.length)} in ${run.terminal}.`}
            {run.state === 'stopped' && `Stopped at step ${run.at + 1} of ${run.steps.length}.`}
            {run.state === 'failed' && !run.error && `Step ${run.at + 1} failed with exit code ${run.results[run.at]?.exitCode ?? 'unknown'}. The steps after it did not run.`}
          </p>
          {run.error && <p className="panel-error" role="alert">{run.error}</p>}
          <ol className="runbook-steps">
            {run.steps.map((step, i) => {
              const result = run.results[i]
              const state = result ? (result.skipped ? 'skipped' : result.exitCode === 0 ? 'worked' : 'failed') : i === run.at && run.state === 'running' ? 'running' : 'waiting'
              return (
                <li key={i} className={`runbook-step ${state}`}>
                  <span className="runbook-mark" aria-label={state}>{state === 'worked' ? <Check size={13} /> : state === 'failed' ? <X size={13} /> : state === 'running' ? <LoaderCircle size={13} className="spin" /> : <Circle size={9} />}</span>
                  <code>{step}</code>
                  <span className="process-meta">{result?.skipped ? 'skipped' : result ? formatDuration(result.durationMs) : ''}</span>
                </li>
              )
            })}
          </ol>
          <div className="row-actions">
            {run.state === 'running' && <button className="text-button small" onClick={stop}>Stop</button>}
            {(run.state === 'failed' || run.state === 'stopped') && (
              <>
                <button className="text-button small primary" onClick={() => void go(run, run.at)}>Try step {run.at + 1} again</button>
                {run.at + 1 < run.steps.length && <button className="text-button small" onClick={skip}>Skip it</button>}
              </>
            )}
            {run.state !== 'running' && <button className="text-button small" onClick={() => { setRun(null); setChosen(null) }}>Close</button>}
          </div>
        </div>
      ) : draft ? (
        <form className="panel-section runbook-form" onSubmit={(e) => { e.preventDefault(); save() }}>
          <label>Name
            <input className="text-input" autoFocus value={draft.name} maxLength={80} placeholder="Deploy the API" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label>Commands, one per line
            <textarea rows={8} spellCheck={false} value={draft.text} placeholder={'git pull\nnpm test\ngit tag v{version}'} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
          </label>
          <p className="setting-note">{draftBlanks.length ? `Asked at each run: ${draftBlanks.join(', ')}.` : 'Write {version} for something to fill in at each run.'}</p>
          <div className="row-actions">
            <button type="submit" className="text-button small primary" disabled={!draft.name.trim() || !stepsFrom(draft.text).length}>Save runbook</button>
            <button type="button" className="text-button small" onClick={() => { setDraft(null); setError(null) }}>Cancel</button>
          </div>
          {recent.length > 0 && <h3>Add a recent command</h3>}
          {recent.map((command) => (
            <div className="command-row" key={command}>
              <code title={command}>{command}</code>
              <button type="button" className="pane-action" aria-label={`Add ${command}`} title="Add to the commands" onClick={() => setDraft((d) => d && { ...d, text: d.text.trim() ? `${d.text.trimEnd()}\n${command}` : command })}><Plus size={13} /></button>
            </div>
          ))}
        </form>
      ) : book ? (
        <form className="panel-section runbook-form" onSubmit={(e) => { e.preventDefault(); begin() }}>
          <p className="runbook-name">{book.name}</p>
          {blanks.map((name, i) => (
            <label key={name}>{name}
              <input className="text-input" autoFocus={i === 0} value={values[name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))} />
            </label>
          ))}
          <ol className="runbook-steps">
            {book.steps.map((step, i) => <li key={i} className="runbook-step"><code>{fill(step, values)}</code></li>)}
          </ol>
          <div className="row-actions">
            <button type="submit" className="text-button small primary" disabled={!sessionId || blanks.some((b) => !values[b]?.trim())}>Run in {terminal}</button>
            <button type="button" className="text-button small" onClick={() => setChosen(null)}>Back</button>
          </div>
        </form>
      ) : (
        <div className="panel-section">
          {books === null && <p className="panel-empty">Loading runbooks…</p>}
          {books?.length === 0 && <p className="panel-empty">A runbook keeps commands you run together, such as a release or a setup, and runs them in order. It stops if one fails.</p>}
          {books?.map((b) => (
            <div key={b.id} className="runbook-row">
              <span className="runbook-title">{b.name}<small>{count(b.steps.length)}</small></span>
              {confirmDelete === b.id ? (
                <>
                  <button className="text-button small danger" onClick={() => eloterm()?.runbooks.delete(b.id).then(() => setConfirmDelete(null)).catch((e) => setError(errorText(e)))}>Delete</button>
                  <button className="text-button small" autoFocus onClick={() => setConfirmDelete(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button className="text-button small" aria-label={`Open ${b.name}`} onClick={() => { setChosen(b.id); setValues({}) }}>Open</button>
                  <button className="pane-action" aria-label={`Edit ${b.name}`} title="Edit" onClick={() => edit({ id: b.id, name: b.name, text: textOf(b.steps) })}><Pencil size={13} /></button>
                  <button className="pane-action" aria-label={`Delete ${b.name}`} title="Delete" onClick={() => setConfirmDelete(b.id)}><Trash2 size={13} /></button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}
