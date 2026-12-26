// The Changes panel (RFC 0007): changed files and their diffs, stage, commit, switch branch, pull and push.
// Every action runs as a normal git command in the focused terminal, so the person sees what ran.
import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Minus, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { errorText, eloterm } from '../bus'
import type { ConflictBlock, GitFile, GitStatus, PullRequestInfo } from '../types'

type Props = {
  onOpenSettings: () => void
  cwd: string | null
  sessionId: string | null
  git: GitStatus | null
  onRefresh: () => void
  onAsk: (mode: string, text?: string) => void
}

function statusLetter(file: GitFile) {
  if (file.untracked) return 'U'
  const code = file.staged ? file.index : file.worktree
  return code === '.' ? '' : code
}

const STATUS_NAMES: Record<string, string> = {
  U: 'New file, not tracked yet',
  M: 'Modified',
  A: 'Added',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
  T: 'Type changed',
}

// An error the person can read and close, next to what caused it
function ErrorNote({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="panel-error" role="alert">
      <span>{text}</span>
      <button className="pane-action" onClick={onClose} aria-label="Dismiss" title="Dismiss"><X size={12} /></button>
    </div>
  )
}

function DiffView({ text }: { text: string }) {
  if (!text.trim()) return <p className="panel-empty">No changes to show.</p>
  return (
    <pre className="diff-view">
      {text.split('\n').slice(0, 800).map((line, i) => {
        const kind = line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : line.startsWith('@@') ? 'hunk' : ''
        return <div key={i} className={kind}>{line || ' '}</div>
      })}
    </pre>
  )
}

const OPERATION_NAMES = { merge: 'Merging', rebase: 'Rebasing onto', 'cherry-pick': 'Cherry-picking', revert: 'Reverting' } as const

// Each conflict in one file, both sides labelled with what git wrote, and the choices (RFC 0007). Keeping a side
// edits the file only; "Mark resolved" stages it with `git add`, visibly in the terminal.
function ConflictView({ cwd, path, rebasing, busy, onAct, onAsk }: {
  cwd: string
  path: string
  rebasing: boolean
  busy: boolean
  onAct: (action: string, args?: Record<string, unknown>) => void
  onAsk: (mode: string, text?: string) => void
}) {
  const bridge = eloterm()!
  const [blocks, setBlocks] = useState<ConflictBlock[] | null>(null)
  const [binary, setBinary] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    bridge.git.conflicts(cwd, path).then((r) => { setBlocks(r.blocks); setBinary(r.binary) }).catch((e: unknown) => setError(errorText(e)))
  }, [bridge, cwd, path])

  const keep = (block: ConflictBlock, choice: 'ours' | 'theirs' | 'both' | 'base') => {
    setError(null)
    bridge.git.resolveBlock(cwd, path, block.id, choice).then((r) => setBlocks(r.blocks)).catch((e: unknown) => setError(errorText(e)))
  }

  // during a rebase, HEAD ("ours") is the branch being rebased onto, so the labels say which is which
  const yours = rebasing ? 'upstream' : 'yours'
  const theirs = rebasing ? 'your commit' : 'incoming'
  const ask = (block: ConflictBlock) => onAsk('ask', [
    `This is a merge conflict in ${path}. Explain what each side changed and propose one combined version.`,
    `Side A (${block.oursLabel || 'HEAD'}, ${yours}):\n${block.ours}`,
    ...(block.base !== null ? [`Common base:\n${block.base}`] : []),
    `Side B (${block.theirsLabel || 'incoming'}, ${theirs}):\n${block.theirs}`,
  ].join('\n\n'))

  return (
    <div className="conflict-view">
      {error && <p className="panel-error">{error}</p>}
      {binary && <p className="panel-empty">A binary file: keep one side whole.</p>}
      {blocks && !binary && blocks.length === 0 && <p className="panel-empty">No conflict markers left. Check the file, then mark it resolved.</p>}
      {blocks?.map((block) => (
        <div className="conflict-block" key={block.id}>
          <p className="conflict-label">Conflict {block.index + 1} of {blocks.length}</p>
          <div className="conflict-side ours">
            <span>{block.oursLabel || 'HEAD'} <small>({yours})</small></span>
            <pre>{block.ours || ' '}</pre>
          </div>
          {block.base !== null && (
            <div className="conflict-side base">
              <span>Common base</span>
              <pre>{block.base || ' '}</pre>
            </div>
          )}
          <div className="conflict-side theirs">
            <span>{block.theirsLabel || 'incoming'} <small>({theirs})</small></span>
            <pre>{block.theirs || ' '}</pre>
          </div>
          <div className="row-actions">
            <button className="text-button small" onClick={() => keep(block, 'ours')}>Keep {yours}</button>
            <button className="text-button small" onClick={() => keep(block, 'theirs')}>Keep {theirs}</button>
            <button className="text-button small" onClick={() => keep(block, 'both')}>Keep both</button>
            <button className="link-button" onClick={() => ask(block)}><Sparkles size={12} /> Ask the assistant</button>
          </div>
        </div>
      ))}
      <div className="row-actions">
        <button className="text-button small primary" disabled={busy || Boolean(blocks?.length)} title={blocks?.length ? 'Resolve every conflict first' : undefined} onClick={() => onAct('resolved', { file: path })}>Mark resolved</button>
        <button className="link-button" disabled={busy} onClick={() => onAct('take', { file: path, side: 'ours' })}>Whole file: {yours}</button>
        <button className="link-button" disabled={busy} onClick={() => onAct('take', { file: path, side: 'theirs' })}>Whole file: {theirs}</button>
      </div>
    </div>
  )
}

export function ChangesPanel({ cwd, sessionId, git, onRefresh, onAsk, onOpenSettings }: Props) {
  const bridge = eloterm()!
  const [selected, setSelected] = useState<{ path: string; staged: boolean } | null>(null)
  const [diff, setDiff] = useState('')
  const [message, setMessage] = useState('')
  const [branch, setBranch] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pr, setPr] = useState<PullRequestInfo | null>(null)
  const [prError, setPrError] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [prForm, setPrForm] = useState({ title: '', body: '', base: 'main' })
  const [deviceCode, setDeviceCode] = useState<{ userCode: string; verificationUri: string } | null>(null)
  const [drafting, setDrafting] = useState(false)

  useEffect(() => {
    if (!cwd || !selected) return
    bridge.git.diff(cwd, selected.path, selected.staged).then(setDiff).catch((e: Error) => setDiff(e.message))
  }, [bridge, cwd, selected, git])

  const loadPr = useCallback(() => {
    if (!cwd || !git?.repo) return
    bridge.git.pullRequest(cwd).then(setPr).catch(() => setPr(null))
  }, [bridge, cwd, git?.repo])

  useEffect(() => {
    loadPr()
  }, [loadPr, git?.branch])

  useEffect(() => bridge.git.onDeviceCode((info) => setDeviceCode(info)), [bridge])

  const connect = (host: 'github' | 'gitlab') => {
    setPrError(null)
    setConnecting(true)
    bridge.git.connectHost(host)
      .then(loadPr)
      .catch((e: unknown) => setPrError(errorText(e)))
      .finally(() => { setDeviceCode(null); setConnecting(false) })
  }

  const act = async (action: string, args?: Record<string, unknown>) => {
    if (!cwd || !sessionId) return
    setError(null)
    setBusy(true)
    try {
      const result = await bridge.git.action(sessionId, cwd, action, args)
      if (result.exitCode !== 0) setError(`git ${action} failed: see the terminal.`)
      else if (action === 'commit') setMessage('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
      onRefresh()
    }
  }

  const draftMessage = async () => {
    if (!cwd) return
    setDrafting(true)
    setError(null)
    const { requestId } = await bridge.ai.ask({ mode: 'commit', cwd, sessionId }).catch((e: unknown) => {
      setError(errorText(e))
      setDrafting(false)
      return { requestId: '' }
    })
    if (!requestId) return
    const off = bridge.ai.onEvent((event) => {
      if (!('requestId' in event) || event.requestId !== requestId) return
      if (event.type === 'text') setMessage((m) => m + event.text)
      if (event.type === 'done' || event.type === 'error') {
        if (event.type === 'error') setError(event.message)
        setDrafting(false)
        off()
      }
    })
    setMessage('')
  }

  if (!git?.repo) {
    return (
      <aside className="side-panel" aria-label="Changes">
        <div className="panel-heading"><div><span className="panel-kicker">Version control</span><h2>Changes</h2></div></div>
        <p className="panel-empty">This folder is not in a git repository. Run <code>git init</code> to start one.</p>
      </aside>
    )
  }

  const conflicted = git.files?.filter((f) => f.conflict) ?? []
  const staged = git.files?.filter((f) => f.staged && !f.conflict) ?? []
  const changed = git.files?.filter((f) => !f.staged && !f.conflict) ?? []
  const showingConflict = selected && conflicted.some((f) => f.path === selected.path)
  const hostName = pr?.host === 'gitlab' ? 'GitLab' : 'GitHub'

  const fileRow = (file: GitFile, isStaged: boolean) => (
    <div
      key={`${isStaged}-${file.path}`}
      className={selected?.path === file.path && selected.staged === isStaged ? 'file-row selected' : 'file-row'}
      onClick={() => setSelected({ path: file.path, staged: isStaged })}
    >
      <span className={`file-status s-${statusLetter(file)}`} title={STATUS_NAMES[statusLetter(file)]}>{statusLetter(file)}</span>
      <span className="file-name" title={file.path}>
        <code>{file.path.split('/').pop()}</code>
        {file.path.includes('/') && <span className="file-dir">{'\u200e' + file.path.slice(0, file.path.lastIndexOf('/'))}</span>}
      </span>
      <button
        className="pane-action"
        disabled={busy}
        title={isStaged ? 'Unstage' : 'Stage'}
        aria-label={isStaged ? `Unstage ${file.path}` : `Stage ${file.path}`}
        onClick={(e) => { e.stopPropagation(); act(isStaged ? 'unstage' : 'stage', { file: file.path }) }}
      >
        {isStaged ? <Minus size={13} /> : <Plus size={13} />}
      </button>
    </div>
  )

  return (
    <aside className="side-panel" aria-label="Changes">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">{git.root?.split('/').pop()}</span>
          <h2>{git.branch ?? 'detached'}</h2>
        </div>
        <span
          className="live-label"
          title={git.upstream ? `${git.ahead ?? 0} to push, ${git.behind ?? 0} to pull (${git.upstream})` : 'This branch is not on the remote yet'}
        >
          {!git.upstream ? 'not pushed' : git.ahead || git.behind ? [git.ahead ? `↑${git.ahead}` : '', git.behind ? `↓${git.behind}` : ''].filter(Boolean).join(' ') : 'up to date'}
        </span>
      </div>

      <div className="panel-section git-actions">
        <button className={git.behind ? 'text-button small primary' : 'text-button small'} disabled={busy} onClick={() => act('pull')}>
          Pull{git.behind ? ` ${git.behind}` : ''}
        </button>
        <button className={git.ahead || !git.upstream ? 'text-button small primary' : 'text-button small'} disabled={busy} onClick={() => act('push')}>
          Push{git.ahead ? ` ${git.ahead}` : ''}
        </button>
        <button className="text-button small" disabled={busy} onClick={() => act('fetch')}>Fetch</button>
        <button className="pane-action" onClick={onRefresh} aria-label="Refresh" title="Refresh"><RefreshCw size={13} /></button>
      </div>

      {error && <ErrorNote text={error} onClose={() => setError(null)} />}

      {git.operation && (
        <div className="panel-section operation-banner">
          <h3>{OPERATION_NAMES[git.operation]} {git.incoming ?? ''}</h3>
          <p className="panel-empty">
            {conflicted.length
              ? `${conflicted.length} ${conflicted.length === 1 ? 'file has' : 'files have'} conflicts. Open each one, choose what to keep, then mark it resolved.`
              : 'No conflicts left. Continue to finish.'}
          </p>
          <div className="row-actions">
            <button className="text-button small primary" disabled={busy || conflicted.length > 0} onClick={() => act('continue')}>Continue</button>
            <button className="text-button small danger" disabled={busy} onClick={() => {
              if (window.confirm(`Abort the ${git.operation}? Your branch goes back to how it was before it started.`)) act('abort')
            }}>Abort</button>
          </div>
        </div>
      )}

      {conflicted.length > 0 && (
        <div className="panel-section">
          <h3>Conflicts ({conflicted.length})</h3>
          {conflicted.map((f) => (
            <div key={`c-${f.path}`} className={selected?.path === f.path ? 'file-row selected' : 'file-row'} onClick={() => setSelected({ path: f.path, staged: false })}>
              <span className="file-status s-C">!</span>
              <code title={f.path}>{f.path}</code>
            </div>
          ))}
        </div>
      )}

      {showingConflict && cwd && (
        <div className="panel-section">
          <h3>{selected.path}</h3>
          <ConflictView key={selected.path} cwd={cwd} path={selected.path} rebasing={git.operation === 'rebase'} busy={busy} onAct={act} onAsk={onAsk} />
        </div>
      )}

      <div className="panel-section">
        <h3>Staged ({staged.length}) {staged.length > 0 && <button className="link-button" disabled={busy} onClick={() => act('unstage')}>Unstage all</button>}</h3>
        {staged.length === 0 && <p className="panel-empty">Nothing staged.</p>}
        {staged.map((f) => fileRow(f, true))}
      </div>

      <div className="panel-section">
        <h3>Changes ({changed.length}) {changed.length > 0 && <button className="link-button" disabled={busy} onClick={() => act('stage')}>Stage all</button>}</h3>
        {changed.length === 0 && <p className="panel-empty">Working tree clean.</p>}
        {changed.map((f) => fileRow(f, false))}
      </div>

      {selected && !showingConflict && (
        <div className="panel-section">
          <h3>{selected.path} {selected.staged ? '(staged)' : ''}</h3>
          <DiffView text={diff} />
          <button className="link-button" onClick={() => onAsk('explain', `Explain this change:\n\n${diff.slice(0, 6000)}`)}>Ask the assistant about this change</button>
        </div>
      )}

      <div className="panel-section">
        <h3>Commit</h3>
        <textarea className="commit-box" rows={3} placeholder="Commit message" value={message} onChange={(e) => setMessage(e.target.value)} aria-label="Commit message" />
        <div className="row-actions">
          <button className="text-button small primary" disabled={busy || !staged.length || !message.trim()} onClick={() => act('commit', { message })}>Commit</button>
          <button className="text-button small" disabled={drafting || !staged.length} onClick={draftMessage} title="Draft from the staged changes; you can edit it before committing">
            <Sparkles size={12} /> {drafting ? 'Drafting…' : 'Draft with AI'}
          </button>
        </div>
      </div>

      <div className="panel-section">
        <h3>Branch</h3>
        <div className="row-actions">
          <input className="text-input" placeholder="Branch name" value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch name" />
          <button className="text-button small" disabled={busy || !branch} onClick={() => act('switch', { branch })}>Switch</button>
          <button className="text-button small" disabled={busy || !branch} onClick={() => act('switch', { branch, create: true })}>Create</button>
        </div>
      </div>

      {pr && (
        <div className="panel-section">
          <h3>{pr.host === 'github' ? 'Pull request' : 'Merge request'}</h3>
          {!pr.connected && pr.canConnect === false && (
            <>
              <p className="panel-empty">
                To see pull requests and checks here, {hostName} needs an OAuth app. Add its client ID in Settings → Code hosts.
              </p>
              <button className="text-button small" onClick={onOpenSettings}>Open Code hosts settings</button>
            </>
          )}
          {!pr.connected && pr.canConnect !== false && (
            <>
              <p className="panel-empty">Connect {hostName} to see pull requests and checks for this branch.</p>
              <button className="text-button small" disabled={connecting} onClick={() => connect(pr.host)}>
                {connecting ? 'Waiting for sign-in…' : `Connect ${hostName}`}
              </button>
              {deviceCode && <p className="device-code">Enter <strong>{deviceCode.userCode}</strong> at {deviceCode.verificationUri}</p>}
            </>
          )}
          {prError && <ErrorNote text={prError} onClose={() => setPrError(null)} />}
          {pr.error && <p className="panel-error">{pr.error}</p>}
          {pr.connected && pr.number && (
            <div className="pr-card">
              <a href={pr.url} target="_blank" rel="noreferrer">#{pr.number} {pr.title} <ExternalLink size={11} /></a>
              <div className="pr-meta">
                <span>{pr.state}</span>
                {pr.reviews && <span>{pr.reviews.approved} approved{pr.reviews.changesRequested ? ` · ${pr.reviews.changesRequested} changes requested` : ''}</span>}
                {pr.checks && pr.checks.total > 0 && <span>checks: {pr.checks.passed} passed{pr.checks.failed ? `, ${pr.checks.failed} failed` : ''}{pr.checks.pending ? `, ${pr.checks.pending} running` : ''}</span>}
              </div>
              <button className="link-button" onClick={() => onAsk('explain', `Summarise pull request #${pr.number}: ${pr.title}`)}>Summarise with the assistant</button>
            </div>
          )}
          {pr.connected && !pr.number && !pr.error && (
            <div className="pr-form">
              <input className="text-input" placeholder="Title" value={prForm.title} onChange={(e) => setPrForm({ ...prForm, title: e.target.value })} />
              <textarea className="commit-box" rows={3} placeholder="Description" value={prForm.body} onChange={(e) => setPrForm({ ...prForm, body: e.target.value })} />
              <div className="row-actions">
                <input className="text-input" placeholder="Into branch" value={prForm.base} onChange={(e) => setPrForm({ ...prForm, base: e.target.value })} />
                <button className="text-button small primary" disabled={!prForm.title || busy} onClick={() => cwd && bridge.git.createPullRequest(cwd, prForm).then(setPr).catch((e: unknown) => setPrError(errorText(e)))}>Create</button>
              </div>
              <button className="link-button" onClick={() => bridge.git.disconnectHost(pr.host).then(loadPr)}>Disconnect {hostName}</button>
            </div>
          )}
        </div>
      )}
    </aside>
  )
}
