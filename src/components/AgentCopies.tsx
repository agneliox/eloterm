// The copies of this repository agents worked in (RFC 0008): what each one changed, file by file, so they can be
// compared; bringing one into the person's folder; and deleting a copy with its branch.
import { useCallback, useEffect, useState } from 'react'
import { eloterm, errorText } from '../bus'
import type { AgentCopy } from '../types'
import { DiffView } from './DiffView'

type Props = { cwd: string | null; sessionId: string | null; refreshKey: string; onOpenChanges: () => void }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function CopyFile({ copy, file }: { copy: AgentCopy; file: AgentCopy['files'][number] }) {
  const [diff, setDiff] = useState<string | null>(null)
  const load = () => {
    eloterm()!.ai.worktreeDiff(copy.id, file.path)
      .then((d) => setDiff(d.cut ? `${d.text}\n(The rest is not shown.)` : d.text.trimEnd()))
      .catch((e: unknown) => setDiff(errorText(e)))
  }
  return (
    <details onToggle={(e) => { if (e.currentTarget.open) load() }}>
      <summary>
        <span className="copy-file">{file.path}</span>
        <span className="copy-count">{file.status === 'D' ? 'deleted' : file.added === null ? 'binary' : `+${file.added} −${file.removed}`}</span>
      </summary>
      {diff === null ? <p className="setting-note">Loading…</p> : <DiffView text={diff} />}
    </details>
  )
}

function Copy({ copy, cwd, sessionId, onChanged, onOpenChanges }: { copy: AgentCopy; cwd: string; sessionId: string | null; onChanged: () => void; onOpenChanges: () => void }) {
  const bridge = eloterm()!
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)
  const act = async (run: () => Promise<void>) => {
    setBusy(true)
    setNote(null)
    try {
      await run()
    } catch (e) {
      setNote({ text: errorText(e), error: true })
    } finally {
      setBusy(false)
      onChanged()
    }
  }
  const bring = () => act(async () => {
    const { exitCode } = await bridge.ai.bringWorktree(copy.id, sessionId, cwd)
    setNote(exitCode === 0
      ? { text: 'Its changes are staged in your folder. Look at them in Changes, then commit.', error: false }
      : { text: 'Git could not bring everything over; the terminal says why. Files with conflicts are in Changes.', error: true })
  })
  const added = copy.files.reduce((n, f) => n + (f.added ?? 0), 0)
  const removed = copy.files.reduce((n, f) => n + (f.removed ?? 0), 0)
  return (
    <article className="agent-copy" aria-label={copy.goal}>
      <p className="agent-copy-goal">{copy.goal}</p>
      <p className="setting-note">
        {copy.error ?? (copy.running ? 'The agent is still working in it' : copy.files.length ? `${plural(copy.files.length, 'file')} changed, +${added} −${removed}` : 'No changes')}
        {copy.broughtAt && !note ? '. Brought into your folder' : ''}
      </p>
      {copy.files.map((f) => <CopyFile key={f.path} copy={copy} file={f} />)}
      {note && <p className={note.error ? 'panel-error' : 'agent-done'} role="status">{note.text}</p>}
      {copy.running ? null : deleting ? (
        <div className="row-actions" role="group" aria-label="Delete this copy">
          <span className="setting-note">{copy.files.length && !copy.broughtAt ? 'Its changes will be lost.' : 'Its folder and branch will be deleted.'}</span>
          <button className="text-button danger" disabled={busy} onClick={() => act(async () => { await bridge.ai.discardWorktree(copy.id) })}>Delete it</button>
          <button className="text-button" onClick={() => setDeleting(false)}>Keep it</button>
        </div>
      ) : (
        <div className="row-actions">
          <button className="text-button" disabled={busy || !sessionId || !copy.files.length} onClick={bring} title="Runs git merge --squash in this terminal">Bring into my folder</button>
          {note && !note.error && <button className="text-button" onClick={onOpenChanges}>Open Changes</button>}
          <button className="text-button" disabled={busy} onClick={() => setDeleting(true)}>Delete copy</button>
        </div>
      )}
    </article>
  )
}

export function AgentCopies({ cwd, sessionId, refreshKey, onOpenChanges }: Props) {
  const [copies, setCopies] = useState<AgentCopy[]>([])
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    eloterm()!.ai.worktrees(cwd).then((list) => { setCopies(list); setError(null) }).catch((e: unknown) => setError(errorText(e)))
  }, [cwd])
  useEffect(() => { load() }, [load, refreshKey])

  if (error) return <p className="panel-error">{error}</p>
  if (!copies.length || !cwd) return null
  return (
    <section className="agent-copies" aria-label="Agents' copies of this repository">
      <p className="panel-kicker">Copies of this repository</p>
      {copies.map((c) => <Copy key={c.id} copy={c} cwd={cwd} sessionId={sessionId} onChanged={load} onOpenChanges={onOpenChanges} />)}
    </section>
  )
}
