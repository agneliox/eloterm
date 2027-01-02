// The person's AI agents, followed and answered from this device (RFC 0008, RFC 0009): what each one does, the step it
// asks about, the changes in its folder, and stopping it. Works only while the switch is on at the computer.
import { useCallback, useEffect, useState } from 'react'
import type { RemoteAgent } from '../types'
import type { Listing, Request } from './useAgents'

type Changes = { repo: boolean; own?: boolean; branch?: string | null; files: { path: string; untracked: boolean }[] }

const STATUS = { working: 'Working', waiting: 'Waiting for you', done: 'Finished', error: 'Stopped with an error' }

function ChangedFiles({ agentId, request }: { agentId: string; request: Request }) {
  const [changes, setChanges] = useState<Changes | null>(null)
  const [diffs, setDiffs] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    setError(null)
    request<Changes>({ t: 'control:changes', agentId }).then((c) => { setChanges(c); setDiffs({}) }).catch((e: Error) => setError(e.message))
  }, [agentId, request])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  const show = (file: string) => {
    if (diffs[file] !== undefined) return
    request<{ text: string; cut: boolean }>({ t: 'control:diff', agentId, file })
      .then((d) => setDiffs((all) => ({ ...all, [file]: `${d.text.trimEnd() || 'No text to show.'}${d.cut ? '\n(The rest is not shown.)' : ''}` })))
      .catch((e: Error) => setDiffs((all) => ({ ...all, [file]: e.message })))
  }
  if (error) return <p className="web-error">{error}</p>
  if (!changes) return <p>Loading…</p>
  if (!changes.repo) return <p>Its folder is not a git repository, so changes cannot be listed.</p>
  return (
    <>
      <p>{changes.own ? (changes.files.length ? 'Everything it changed in its own copy of the repository.' : 'It has changed nothing in its copy yet.') : changes.files.length ? 'Everything not committed in its folder, including changes the agent did not make.' : 'No changes that are not committed.'} <button className="link-button" onClick={load}>Refresh</button></p>
      {changes.files.map((f) => (
        <details key={f.path} className="web-file" onToggle={(e) => e.currentTarget.open && show(f.path)}>
          <summary>{f.path}{f.untracked ? ' (new)' : ''}</summary>
          <pre>{(diffs[f.path] ?? 'Loading…').split('\n').map((line, i) => <span key={i} className={/^\+(?!\+\+)/.test(line) ? 'added' : /^-(?!--)/.test(line) ? 'removed' : undefined}>{line}{'\n'}</span>)}</pre>
        </details>
      ))}
    </>
  )
}

function AgentCard({ agent, request, refresh, onTerminal }: { agent: RemoteAgent; request: Request; refresh: () => void; onTerminal: (() => void) | null }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [changes, setChanges] = useState(false)
  const act = (message: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    request({ agentId: agent.id, ...message }).catch((e: Error) => setError(e.message)).finally(() => { setBusy(false); setStopping(false); refresh() })
  }
  const running = agent.status === 'working' || agent.status === 'waiting'
  const last = agent.steps.at(-1)
  return (
    <article className={`web-agent ${agent.status}`} aria-label={agent.goal}>
      <h3>{agent.goal}</h3>
      <p className="web-agent-status"><strong>{STATUS[agent.status]}</strong> in <code>{agent.cwd}</code></p>
      {agent.approval && (
        <div className="web-ask" role="group" aria-label="Approve the next step" key={agent.approval.approvalId}>
          <p>{agent.approval.kind === 'command' ? 'Run this command?' : 'Allow this?'}</p>
          <pre>{agent.approval.detail}</pre>
          {agent.approval.reason && <p className="web-muted">{agent.approval.reason}</p>}
          <div className="web-row">
            <button className="text-button primary" disabled={busy} onClick={() => act({ t: 'control:decide', approvalId: agent.approval!.approvalId, decision: 'run' })}>Allow once</button>
            <button className="text-button" disabled={busy} onClick={() => act({ t: 'control:decide', approvalId: agent.approval!.approvalId, decision: 'skip' })}>Skip</button>
          </div>
        </div>
      )}
      {agent.summary ? <p>{agent.summary}</p> : !agent.approval && last && <p className="web-muted">{last.text}</p>}
      {error && <p className="web-error" role="status">{error}</p>}
      {agent.steps.length > 0 && (
        <details>
          <summary>Steps ({agent.steps.length})</summary>
          <ol className="web-steps">
            {agent.steps.map((s, i) => <li key={i} className={s.kind}>{s.kind === 'skipped' && 'Skipped: '}{s.kind === 'result' && s.exitCode !== undefined && `Exit code ${s.exitCode ?? 'unknown'}: `}{s.text}</li>)}
          </ol>
        </details>
      )}
      <details onToggle={(e) => setChanges(e.currentTarget.open)}>
        <summary>Changes in its folder</summary>
        {changes && <ChangedFiles agentId={agent.id} request={request} />}
      </details>
      <div className="web-row">
        {onTerminal && <button className="text-button" onClick={onTerminal}>Open its terminal</button>}
        {running && !stopping && <button className="text-button" onClick={() => setStopping(true)}>Stop the agent</button>}
        {running && stopping && (
          <>
            <button className="text-button danger" disabled={busy} onClick={() => act({ t: 'control:stop' })}>Yes, stop it</button>
            <button className="text-button" onClick={() => setStopping(false)}>Keep it running</button>
          </>
        )}
      </div>
    </article>
  )
}

export function AgentsView({ listing, error, request, refresh, machine, sessions, onTerminal }: {
  listing: Listing | null
  error: string | null
  request: Request
  refresh: () => void
  machine: string
  sessions: string[]
  onTerminal: (id: string) => void
}) {
  return (
    <div className="web-agents">
      <h2>Agents on {machine}</h2>
      {error ? <p className="web-error">{error} <button className="link-button" onClick={refresh}>Try again</button></p>
        : !listing ? <p>Loading…</p>
        : !listing.enabled ? <p>To follow agents here, open Eloterm on {machine}, go to Account and turn on “Let the devices allowed below follow AI agents and answer them”.</p>
        : listing.closed ? <p>Eloterm is closed on {machine}. Agents run in its window, so none is running.</p>
        : listing.agents.length === 0 ? <p>No agents since Eloterm was opened on {machine}. Start one there, in the Assistant panel.</p>
        : listing.agents.map((a) => <AgentCard key={a.id} agent={a} request={request} refresh={refresh} onTerminal={sessions.includes(a.sessionId) ? () => onTerminal(a.sessionId) : null} />)}
    </div>
  )
}
