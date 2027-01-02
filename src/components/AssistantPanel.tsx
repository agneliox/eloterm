// The assistant (RFC 0008): ask about the session, turn words into a command, explain, fix the last failure, suggest
// next commands as chips, and run agents with approvals. Commands are only ever placed on the line, never run from
// here; agents run theirs in a tab of their own after the approval rules. What is sent can be previewed first and
// secrets are masked (RFC 0010).
import { useCallback, useEffect, useRef, useState } from 'react'
import { Bot, CornerDownLeft, Eye, Plus, Sparkles, Square, Wrench } from 'lucide-react'
import { eloterm } from '../bus'
import { AgentHistory } from './AgentHistory'
import { LocalModels } from './LocalModels'
import type { AgentStep, AiContextLevel, AiEvent, CommandEntry, Settings, Tab } from '../types'

type Props = {
  settings: Settings
  tab: Tab | null
  sessionId: string | null
  cwd: string | null
  lastFailure: CommandEntry | null
  seed: { mode: string; text?: string; key: number } | null
  onPutOnLine: (text: string) => void
  onTabContext: (patch: Partial<Tab>) => void
  onOpenSettings: () => void
  onAttention: () => void
}

type Message = { role: 'user' | 'assistant'; text: string; commands?: string[]; error?: boolean; pending?: boolean }
type Mode = 'ask' | 'command' | 'agent'
type Approval = { approvalId: string; kind: string; detail: string; reason: string }
type AgentState = { id: string; goal: string; steps: AgentStep[]; approval: Approval | null; done: string | null; error: string | null }
type Pending = { mode: string; text?: string; selection?: string; preview: string; masked: number }

const CONTEXT_LABELS: Record<AiContextLevel, string> = {
  none: 'Nothing',
  line: 'Folder only',
  commands: 'Recent commands',
  output: 'Commands and output',
}

// Text with fenced code blocks shown as code.
function Rich({ text }: { text: string }) {
  const parts = text.split(/```[a-z]*\n?/)
  return (
    <>
      {parts.map((part, i) => (i % 2 === 1 ? <pre key={i} className="ai-code">{part.replace(/\n$/, '')}</pre> : part.trim() ? <p key={i}>{part.trim()}</p> : null))}
    </>
  )
}

export function AssistantPanel({ settings, tab, sessionId, cwd, lastFailure, seed, onPutOnLine, onTabContext, onOpenSettings, onAttention }: Props) {
  const bridge = eloterm()!
  const [mode, setMode] = useState<Mode>('ask')
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [chips, setChips] = useState<string[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [requestId, setRequestId] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [agent, setAgent] = useState<AgentState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const seedKey = useRef<number | null>(null)
  const requestMode = useRef<string>('ask')

  const ai = settings.ai
  const context: AiContextLevel = tab?.aiContext ?? ai.context
  const noAi = Boolean(tab?.noAi)
  const busy = Boolean(requestId)

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages, agent])

  // streamed replies and agent events
  useEffect(() => bridge.ai.onEvent((event: AiEvent) => {
    if (event.type === 'text' && event.requestId === requestId) {
      setMessages((all) => all.map((m, i) => (i === all.length - 1 && m.pending ? { ...m, text: m.text + event.text } : m)))
    } else if (event.type === 'done' && event.requestId === requestId) {
      setRequestId(null)
      if (requestMode.current === 'suggest') {
        setChips(event.commands ?? [])
        setMessages((all) => all.filter((m) => !m.pending))
      } else {
        setMessages((all) => all.map((m) => (m.pending ? { role: 'assistant', text: event.text, commands: event.commands } : m)))
        if (event.conversationId) setConversationId(event.conversationId)
      }
    } else if (event.type === 'error' && event.requestId === requestId) {
      setRequestId(null)
      setMessages((all) => all.map((m) => (m.pending ? { role: 'assistant', text: event.message, error: true } : m)))
    } else if (event.type === 'agent-step') {
      setAgent((a) => (a && a.id === event.agentId ? { ...a, steps: [...a.steps, event.step] } : a))
    } else if (event.type === 'agent-approval') {
      setAgent((a) => (a && a.id === event.agentId ? { ...a, approval: { approvalId: event.approvalId, kind: event.kind, detail: event.detail, reason: event.reason } } : a))
      onAttention()
      if (!document.hasFocus()) bridge.app.notify('The agent is waiting for you', event.detail.slice(0, 120))
    } else if (event.type === 'agent-decided') {
      // answered here or from another device (RFC 0008)
      setAgent((a) => (a && a.id === event.agentId && a.approval?.approvalId === event.approvalId ? { ...a, approval: null } : a))
    } else if (event.type === 'agent-done') {
      setAgent((a) => (a && a.id === event.agentId ? { ...a, done: event.summary, approval: null } : a))
    } else if (event.type === 'agent-error') {
      setAgent((a) => (a && a.id === event.agentId ? { ...a, error: event.message, approval: null } : a))
    }
  }), [bridge, requestId, onAttention])

  const send = useCallback(async (request: { mode: string; text?: string; selection?: string }) => {
    setError(null)
    setPending(null)
    requestMode.current = request.mode
    const label = request.mode === 'fix' ? `Why did \`${lastFailure?.command ?? 'the last command'}\` fail?`
      : request.mode === 'suggest' ? null
      : request.mode === 'explain' ? `Explain: ${request.text ?? 'the selection'}`
      : request.text ?? ''
    if (request.mode !== 'suggest') setChips([])
    setMessages((all) => [...(label ? [...all, { role: 'user' as const, text: label }] : all), { role: 'assistant', text: '', pending: true }])
    try {
      const { requestId: id } = await bridge.ai.ask({
        ...request,
        sessionId,
        cwd,
        context,
        noAi,
        conversationId: request.mode === 'ask' ? conversationId : null,
      })
      setRequestId(id)
    } catch (e) {
      setMessages((all) => all.map((m) => (m.pending ? { role: 'assistant', text: (e as Error).message, error: true } : m)))
    }
  }, [bridge, sessionId, cwd, context, noAi, conversationId, lastFailure])

  // shows what will be sent first, when the person asked for that (RFC 0010)
  const prepare = useCallback(async (request: { mode: string; text?: string; selection?: string }) => {
    if (!ai.showBeforeSend) {
      send(request)
      return
    }
    try {
      const preview = await bridge.ai.preview({ ...request, sessionId, cwd, context, noAi })
      setPending({ ...request, preview: preview.text, masked: preview.masked })
    } catch (e) {
      setError((e as Error).message)
    }
  }, [ai.showBeforeSend, bridge, send, sessionId, cwd, context, noAi])

  // requests from elsewhere in the window (Ask why it failed, Explain)
  useEffect(() => {
    if (!seed || seedKey.current === seed.key || noAi || !ai.provider) return
    seedKey.current = seed.key
    setMode('ask')
    void Promise.resolve().then(() => prepare({ mode: seed.mode, text: seed.text }))
  }, [seed, prepare, noAi, ai.provider])

  const submit = () => {
    const text = input.trim()
    if (!text || busy) return
    setInput('')
    if (mode === 'agent') {
      startAgent(text)
      return
    }
    prepare({ mode: mode === 'command' ? 'command' : 'ask', text })
  }

  const startAgent = async (goal: string, folder: string | null = cwd) => {
    setError(null)
    try {
      const started = await bridge.ai.startAgent({ goal, cwd: folder, sessionId, noAi })
      setAgent({ id: started.agentId, goal, steps: [], approval: null, done: null, error: null })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const decide = async (decision: 'run' | 'skip' | 'always') => {
    if (!agent?.approval) return
    await bridge.ai.approve(agent.id, agent.approval.approvalId, decision)
    // a next question may have arrived already: clear only the one answered
    setAgent((a) => (a && a.approval?.approvalId === agent.approval?.approvalId ? { ...a, approval: null } : a))
  }

  const header = (
    <div className="panel-heading">
      <div>
        <span className="panel-kicker">Assistant</span>
        <h2>{ai.provider ? `${ai.provider}${ai.models[ai.provider] ? ` · ${ai.models[ai.provider]}` : ''}` : 'No provider'}</h2>
      </div>
      <button className="icon-button" title="New conversation" aria-label="New conversation" onClick={() => { setMessages([]); setChips([]); setConversationId(null) }}>
        <Plus size={15} />
      </button>
    </div>
  )

  const tabControls = (
    <div className="ai-context">
      <label>
        This tab shares
        <select value={context} disabled={noAi} onChange={(e) => onTabContext({ aiContext: e.target.value as AiContextLevel })}>
          {(Object.keys(CONTEXT_LABELS) as AiContextLevel[]).map((level) => <option key={level} value={level}>{CONTEXT_LABELS[level]}</option>)}
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={noAi} onChange={(e) => onTabContext({ noAi: e.target.checked })} /> No AI in this tab</label>
      {tab?.private && <p className="setting-note">Private tab: only the folder is shared.</p>}
    </div>
  )

  if (!ai.provider) {
    return (
      <aside className="side-panel assistant-panel">
        {header}
        <div className="panel-section">
          <LocalModels settings={settings} />
        </div>
        <div className="panel-section">
          <p className="setting-note">Or use your own key for Anthropic, OpenAI or Google, or Eloterm AI through your account.</p>
          <button className="text-button" onClick={onOpenSettings}>Open AI settings</button>
        </div>
      </aside>
    )
  }

  return (
    <aside className="side-panel assistant-panel">
      {header}
      {tabControls}
      {noAi ? (
        <p className="panel-empty">AI is off for this tab. Nothing from it is sent.</p>
      ) : (
        <>
          <div className="ai-modes" role="tablist">
            {(['ask', 'command', 'agent'] as Mode[]).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'active' : ''} onClick={() => setMode(m)}>
                {{ ask: 'Ask', command: 'Command', agent: 'Agent' }[m]}
              </button>
            ))}
          </div>

          <div className="ai-quick">
            <button className="text-button" disabled={!lastFailure || busy} onClick={() => prepare({ mode: 'fix' })} title={lastFailure?.command ?? 'No failed command in this terminal'}>
              <Wrench size={13} /> Why did it fail?
            </button>
            <button className="text-button" disabled={busy} onClick={() => prepare({ mode: 'suggest' })}>
              <Sparkles size={13} /> Suggest next
            </button>
          </div>
          {chips.length > 0 && (
            <div className="ai-chips" aria-label="Suggested commands">
              {chips.map((c) => <button key={c} className="ai-chip" title="Put on the line" onClick={() => onPutOnLine(c)}>{c}</button>)}
            </div>
          )}

          <div className="ai-thread" ref={listRef}>
            {mode !== 'agent' && messages.length === 0 && (
              <p className="panel-empty">{mode === 'command' ? 'Describe what you want to do; the command is placed on the line for you to check.' : 'Ask about this terminal, a command or an error.'}</p>
            )}
            {mode !== 'agent' && messages.map((m, i) => (
              <div key={i} className={`ai-message ${m.role}${m.error ? ' error' : ''}`}>
                {m.pending && !m.text ? <p className="live-label">Thinking…</p> : <Rich text={m.text} />}
                {m.commands && m.commands.length > 0 && (
                  <div className="ai-chips">
                    {m.commands.map((c) => (
                      <button key={c} className="ai-chip" onClick={() => onPutOnLine(c)} title="Put on the line (not run)">
                        <CornerDownLeft size={12} /> {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {mode === 'agent' && !agent && (
              <p className="panel-empty">
                Describe a task. The agent works in a new tab; {ai.approvalMode === 'ask' ? 'every command waits for your approval' : ai.approvalMode === 'safe' ? 'read-only commands run, everything else asks' : 'commands inside the allowed folder run, destructive ones ask'}{ai.agentSandbox ? ', inside a sandbox' : ''}.
              </p>
            )}
            {mode === 'agent' && !agent && <AgentHistory onRunAgain={(goal, folder) => startAgent(goal, folder)} />}
            {mode === 'agent' && agent && (
              <div className="agent-log">
                <p className="agent-goal"><Bot size={14} /> {agent.goal}</p>
                {agent.steps.map((s, i) => (
                  <div key={i} className={`agent-step ${s.kind}`}>
                    {s.kind === 'command' ? <code>$ {s.text}</code>
                      : s.kind === 'result' ? <pre className={s.exitCode === 0 ? '' : 'failed'}>{s.exitCode !== undefined && s.exitCode !== null ? `exit ${s.exitCode}\n` : ''}{s.text}</pre>
                      : s.kind === 'skipped' ? <p>Skipped: <code>{s.text}</code></p>
                      : s.kind === 'tool' ? <p className="agent-tool">{s.text}</p>
                      : <Rich text={s.text} />}
                  </div>
                ))}
                {agent.approval && (
                  <div className="agent-approval" role="alertdialog" aria-label="Approve the agent's next step">
                    <p className="panel-kicker">{agent.approval.kind === 'command' ? 'Run this command?' : 'Allow this?'}</p>
                    <code>{agent.approval.detail}</code>
                    <p className="setting-note">{agent.approval.reason}</p>
                    <div className="row-actions">
                      <button className="text-button primary" onClick={() => decide('run')}>Run</button>
                      <button className="text-button" onClick={() => decide('skip')}>Skip</button>
                      <button className="text-button" onClick={() => decide('always')} title="Allow these programs (or this tool) without asking; destructive commands still ask">Always</button>
                    </div>
                  </div>
                )}
                {agent.done && <p className="agent-done">{agent.done}</p>}
                {agent.error && <p className="panel-error">{agent.error}</p>}
                {(agent.done || agent.error) && <button className="text-button" onClick={() => setAgent(null)}>Past agents</button>}
                {!agent.done && !agent.error && (
                  <button className="text-button" onClick={() => bridge.ai.stopAgent(agent.id)}><Square size={12} /> Stop the agent</button>
                )}
              </div>
            )}
          </div>

          {pending && (
            <div className="ai-preview">
              <p className="panel-kicker"><Eye size={12} /> This will be sent to {ai.provider}{pending.masked ? ` (${pending.masked} secret${pending.masked === 1 ? '' : 's'} masked)` : ''}</p>
              <pre>{pending.preview}</pre>
              <div className="row-actions">
                <button className="text-button primary" onClick={() => send(pending)}>Send</button>
                <button className="text-button" onClick={() => setPending(null)}>Cancel</button>
              </div>
            </div>
          )}
          {error && <p className="panel-error">{error}</p>}

          <form className="ai-input" onSubmit={(e) => { e.preventDefault(); submit() }}>
            <textarea
              className="text-input"
              rows={2}
              value={input}
              placeholder={mode === 'agent' ? 'Task for the agent, e.g. "make the tests pass"' : mode === 'command' ? 'e.g. find files over 100 MB here' : 'Ask about this terminal'}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }}
            />
            {busy ? (
              <button type="button" className="text-button" onClick={() => { if (requestId) bridge.ai.cancel(requestId) }}>Stop</button>
            ) : (
              <button type="submit" className="text-button primary" disabled={!input.trim() || (mode === 'agent' && Boolean(agent && !agent.done && !agent.error))}>
                {mode === 'agent' ? 'Start' : 'Send'}
              </button>
            )}
          </form>
        </>
      )}
    </aside>
  )
}
