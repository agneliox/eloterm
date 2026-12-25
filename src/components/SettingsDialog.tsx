// Settings (RFC 0004 themes, RFC 0006 history, RFC 0008 AI, RFC 0010 privacy). Secrets typed here go
// straight to the system keychain; the settings file never holds them.
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { orbit } from '../bus'
import type { AgentsStatus, AiTask, McpServerConfig, ProviderId, Settings } from '../types'

type Props = { settings: Settings; onClose: () => void }
type Section = 'general' | 'history' | 'ai' | 'mcp' | 'git' | 'privacy'

const PROVIDERS: { id: ProviderId; name: string; keyed: boolean; hint: string }[] = [
  { id: 'anthropic', name: 'Anthropic (Claude)', keyed: true, hint: 'For example claude-sonnet-5-5 or claude-opus-5-5' },
  { id: 'openai', name: 'OpenAI, or any OpenAI-compatible server', keyed: true, hint: 'The model name your account offers' },
  { id: 'google', name: 'Google (Gemini)', keyed: true, hint: 'The Gemini model name your account offers' },
  { id: 'ollama', name: 'Local model (Ollama)', keyed: false, hint: 'A model you pulled, for example qwen3.5:9b' },
  { id: 'orbit', name: 'Orbit AI (with your Orbit account, no key needed)', keyed: false, hint: 'Questions go through the Orbit server to Anthropic; they are not stored, but they are not end-to-end encrypted.' },
]

const TASKS: [AiTask, string][] = [
  ['command', 'Command from words'],
  ['suggest', 'Next-command suggestions'],
  ['explain', 'Explain'],
  ['fix', 'Why did it fail?'],
  ['ask', 'Questions'],
  ['commit', 'Commit messages'],
  ['agent', 'Agents'],
]

function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="setting-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  )
}

function ProviderKey({ provider }: { provider: ProviderId }) {
  const bridge = orbit()!
  const [has, setHas] = useState(false)
  const [value, setValue] = useState('')
  const [test, setTest] = useState<string | null>(null)
  useEffect(() => {
    bridge.secrets.has(`ai.${provider}`).then(setHas)
  }, [bridge, provider])
  return (
    <div className="key-row">
      <input
        className="text-input"
        type="password"
        placeholder={has ? 'Key saved in the system keychain' : 'Paste your API key'}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={`${provider} API key`}
      />
      <button className="text-button" disabled={!value} onClick={async () => { await bridge.secrets.set(`ai.${provider}`, value); setValue(''); setHas(true) }}>Save key</button>
      {has && <button className="text-button" onClick={async () => { await bridge.secrets.set(`ai.${provider}`, null); setHas(false) }}>Remove</button>}
      <button className="text-button" onClick={async () => { setTest('Checking…'); const r = await bridge.ai.testProvider(provider); setTest(r.message) }}>Test</button>
      {test && <small className="key-test">{test}</small>}
    </div>
  )
}

function McpSettings({ settings }: { settings: Settings }) {
  const bridge = orbit()!
  const [status, setStatus] = useState<{ name: string; connected: boolean; tools: string[]; error?: string }[]>([])
  const [draft, setDraft] = useState({ name: '', command: '', url: '' })
  useEffect(() => {
    bridge.ai.mcpStatus().then(setStatus).catch(() => setStatus([]))
  }, [bridge, settings.ai.mcpServers])
  const save = (servers: McpServerConfig[]) => bridge.settings.update({ ai: { mcpServers: servers } })
  return (
    <>
      <p className="setting-note">MCP servers give the assistant and agents extra tools. Only add servers you trust; each tool asks before its first use.</p>
      {settings.ai.mcpServers.map((server, index) => {
        const s = status.find((x) => x.name === server.name)
        return (
          <div className="mcp-row" key={server.name}>
            <label className="check"><input type="checkbox" checked={server.enabled} onChange={(e) => save(settings.ai.mcpServers.map((x, i) => (i === index ? { ...x, enabled: e.target.checked } : x)))} /> <strong>{server.name}</strong></label>
            <code>{server.url ?? [server.command, ...(server.args ?? [])].join(' ')}</code>
            <small>{s ? (s.connected ? `${s.tools.length} tools` : s.error ?? 'not connected') : ''}</small>
            <button className="text-button" onClick={() => save(settings.ai.mcpServers.filter((_, i) => i !== index))}>Remove</button>
          </div>
        )
      })}
      <div className="mcp-add">
        <input className="text-input" placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <input className="text-input" placeholder="Command (local), e.g. npx -y @modelcontextprotocol/server-filesystem ~/work" value={draft.command} onChange={(e) => setDraft({ ...draft, command: e.target.value })} />
        <input className="text-input" placeholder="or URL (remote), e.g. https://example.com/mcp" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} />
        <button
          className="text-button primary"
          disabled={!draft.name || (!draft.command && !draft.url) || settings.ai.mcpServers.some((s) => s.name === draft.name)}
          onClick={() => {
            const parts = draft.command.trim().split(/\s+/).filter(Boolean)
            const server: McpServerConfig = draft.url
              ? { name: draft.name, url: draft.url.trim(), enabled: true }
              : { name: draft.name, command: parts[0], args: parts.slice(1), enabled: true }
            save([...settings.ai.mcpServers, server])
            setDraft({ name: '', command: '', url: '' })
          }}
        >Add server</button>
      </div>
    </>
  )
}

// Importing the shell's own history once (RFC 0006); secrets are masked or dropped as for new commands.
function ImportHistory() {
  const bridge = orbit()!
  const [list, setList] = useState<{ shell: string; path: string; imported: string | null }[]>([])
  const [result, setResult] = useState<Record<string, string>>({})
  useEffect(() => {
    bridge.history.importSources().then(setList).catch(() => setList([]))
  }, [bridge])
  if (!list.length) return null
  return (
    <>
      <h3 className="setting-heading">Import from your shell</h3>
      {list.map((s) => (
        <div className="mcp-row" key={s.path}>
          <strong>{s.shell}</strong>
          <code>{s.path}</code>
          <small>{result[s.path] ?? (s.imported ? 'imported before' : '')}</small>
          <button
            className="text-button"
            onClick={() => {
              setResult((r) => ({ ...r, [s.path]: 'Importing…' }))
              bridge.history.import(s.path)
                .then((r) => setResult((all) => ({ ...all, [s.path]: `${r.added} added of ${r.found}` })))
                .catch((e: Error) => setResult((all) => ({ ...all, [s.path]: e.message })))
            }}
          >Import</button>
        </div>
      ))}
    </>
  )
}

// Orbit as an MCP server (RFC 0008): off by default; each agent is allowed by name the first time it connects.
function OutsideAgents() {
  const bridge = orbit()!
  const [status, setStatus] = useState<AgentsStatus | null>(null)
  const [config, setConfig] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    bridge.ai.agents('status').then(setStatus).catch(() => setStatus(null))
    bridge.ai.mcpServerCommand().then((c) => setConfig(JSON.stringify({ mcpServers: { orbit: c } }, null, 2)))
    return bridge.host.onEvent((e) => {
      if (e.t === 'agents') setStatus(e.status)
    })
  }, [bridge])
  if (!status) return null
  return (
    <>
      <h3 className="setting-heading">Outside agents</h3>
      <Toggle
        label="Let outside agents use Orbit's terminals"
        hint="Agents such as Claude Code or Codex can list your terminals, read what they show (secrets masked), open a terminal and put a command on its line. They never run or type anything, and never see private tabs. You allow each agent the first time."
        checked={status.enabled}
        onChange={(v) => bridge.ai.agents('configure', v).then(setStatus)}
      />
      {status.enabled && (
        <>
          <p className="setting-note">Add Orbit to the agent's MCP servers with this entry (the same for Claude Code, Codex and other MCP clients):</p>
          <pre className="setting-code">{config}</pre>
          <div>
            <button className="text-button" onClick={() => navigator.clipboard.writeText(config).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
        </>
      )}
      {status.approved.length > 0 && <p className="setting-note">Allowed agents:</p>}
      {status.approved.map((name) => (
        <div className="mcp-row" key={name}>
          <strong>{name}</strong>
          <small>{status.connected.includes(name) ? 'connected' : 'not connected'}</small>
          <span />
          <button className="text-button" onClick={() => bridge.ai.agents('revoke', name).then(setStatus)}>Remove</button>
        </div>
      ))}
    </>
  )
}

export function SettingsDialog({ settings, onClose }: Props) {
  const bridge = orbit()!
  const [section, setSection] = useState<Section>('general')
  const update = (patch: unknown) => bridge.settings.update(patch)
  const ai = settings.ai

  return (
    <div className="overlay" role="dialog" aria-label="Settings" onMouseDown={onClose}>
      <div className="dialog settings-dialog" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="dialog-heading">
          <h2>Settings</h2>
          <button className="pane-action" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="settings-body">
          <nav className="settings-nav">
            {(['general', 'history', 'ai', 'mcp', 'git', 'privacy'] as Section[]).map((s) => (
              <button key={s} className={s === section ? 'active' : ''} onClick={() => setSection(s)}>
                {{ general: 'General', history: 'History', ai: 'AI', mcp: 'MCP servers', git: 'Code hosts', privacy: 'Privacy' }[s]}
              </button>
            ))}
          </nav>
          <div className="settings-content">
            {section === 'general' && (
              <>
                <label className="setting-row">
                  <span>Theme</span>
                  <select value={settings.theme} onChange={(e) => update({ theme: e.target.value })}>
                    <option value="system">Follow the system</option>
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                  </select>
                </label>
                <Toggle label="Shell integration" hint="Needed for history, command marks and AI. Applies to new terminals." checked={settings.shellIntegration === true} onChange={(v) => update({ shellIntegration: v })} />
                <Toggle label="Keep sessions running when the window closes" hint="Reopening the window brings back the same tabs and output." checked={settings.keepSessionsRunning} onChange={(v) => update({ keepSessionsRunning: v })} />
                <label className="setting-row">
                  <span>Orbit service<small>For sign-in, sync and opening terminals from other devices (RFC 0005).</small></span>
                  <input className="text-input" value={settings.account.server} onChange={(e) => update({ account: { server: e.target.value.trim() } })} />
                </label>
                <button className="text-button danger" onClick={() => bridge.app.endAllSessions()}>End all sessions now</button>
              </>
            )}
            {section === 'history' && (
              <>
                <Toggle label="Keep command history" checked={settings.history.enabled} onChange={(v) => update({ history: { enabled: v } })} />
                <label className="setting-row">
                  <span>Commands that contain a secret<small>Tokens, keys and passwords are found by pattern.</small></span>
                  <select value={settings.history.secretAction} onChange={(e) => update({ history: { secretAction: e.target.value } })}>
                    <option value="mask">Save with the secret masked</option>
                    <option value="drop">Do not save</option>
                  </select>
                </label>
                <Toggle label="Keep the last lines of failed commands" hint="Lets the assistant explain an error later. Off by default: output can hold secrets." checked={settings.history.keepFailedOutput} onChange={(v) => update({ history: { keepFailedOutput: v } })} />
                <Toggle label="Ctrl+R opens Orbit's history search" hint="Turn off to give Ctrl+R back to the shell." checked={settings.history.ctrlR} onChange={(v) => update({ history: { ctrlR: v } })} />
                <label className="setting-row">
                  <span>Keep history for<small>Older commands are removed from this device; every synced device keeps the same limit.</small></span>
                  <select value={settings.history.keepDays} onChange={(e) => update({ history: { keepDays: Number(e.target.value) } })}>
                    <option value={0}>Forever</option>
                    <option value={365}>1 year</option>
                    <option value={90}>90 days</option>
                    <option value={30}>30 days</option>
                  </select>
                </label>
                <p className="setting-note">A command typed with a leading space is never recorded. Private terminals (Ctrl+Shift+P) record nothing.</p>
                <ImportHistory />
              </>
            )}
            {section === 'ai' && (
              <>
                <label className="setting-row">
                  <span>Provider</span>
                  <select value={ai.provider ?? ''} onChange={(e) => update({ ai: { provider: e.target.value || null } })}>
                    <option value="">Not chosen</option>
                    {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                {PROVIDERS.map((p) => (
                  <fieldset key={p.id} className={ai.provider === p.id ? 'provider active' : 'provider'}>
                    <legend>{p.name}</legend>
                    <label className="setting-row">
                      <span>Model<small>{p.hint}</small></span>
                      <input className="text-input" value={ai.models[p.id]} onChange={(e) => update({ ai: { models: { [p.id]: e.target.value } } })} />
                    </label>
                    {(p.id === 'openai' || p.id === 'ollama') && (
                      <label className="setting-row">
                        <span>Server address</span>
                        <input className="text-input" value={ai.baseUrls[p.id]} onChange={(e) => update({ ai: { baseUrls: { [p.id]: e.target.value } } })} />
                      </label>
                    )}
                    {p.keyed ? <ProviderKey provider={p.id} /> : (
                      <button className="text-button" onClick={async () => { const r = await bridge.ai.testProvider(p.id); alertText(r.message) }}>Test</button>
                    )}
                  </fieldset>
                ))}
                <label className="setting-row">
                  <span>What the assistant may see, by default<small>Each tab can change this in the assistant panel.</small></span>
                  <select value={ai.context} onChange={(e) => update({ ai: { context: e.target.value } })}>
                    <option value="none">Nothing</option>
                    <option value="line">The question only</option>
                    <option value="commands">Recent commands</option>
                    <option value="output">Recent commands and output</option>
                  </select>
                </label>
                <Toggle label="Include the folder's git state" checked={ai.includeGit} onChange={(v) => update({ ai: { includeGit: v } })} />
                <Toggle label="Show what will be sent before sending" checked={ai.showBeforeSend} onChange={(v) => update({ ai: { showBeforeSend: v } })} />
                <label className="setting-row">
                  <span>Agent approval mode</span>
                  <select value={ai.approvalMode} onChange={(e) => update({ ai: { approvalMode: e.target.value } })}>
                    <option value="ask">Ask every time</option>
                    <option value="safe">Allow safe commands (read-only)</option>
                    <option value="folder">Allow in one folder</option>
                  </select>
                </label>
                {ai.approvalMode === 'folder' && (
                  <label className="setting-row">
                    <span>Allowed folder</span>
                    <input className="text-input" value={ai.allowedFolder ?? ''} placeholder="/home/you/work/project" onChange={(e) => update({ ai: { allowedFolder: e.target.value || null } })} />
                  </label>
                )}
                <label className="setting-row">
                  <span>Network addresses agents may reach without asking<small>Comma-separated host names, for example registry.npmjs.org</small></span>
                  <input className="text-input" value={ai.networkAllow.join(', ')} onChange={(e) => update({ ai: { networkAllow: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) } })} />
                </label>
                <Toggle
                  label="Run agents in a sandbox"
                  hint="The agent's terminal can write only in its folder, has no network, and cannot see ~/.ssh, cloud keys or Orbit's own data. Needs bubblewrap (bwrap). Approvals still apply."
                  checked={ai.agentSandbox}
                  onChange={(v) => update({ ai: { agentSandbox: v } })}
                />
                <Toggle label="Notify me when an AI tool in a terminal needs input" checked={ai.aiToolsNotify} onChange={(v) => update({ ai: { aiToolsNotify: v } })} />
                <h3 className="setting-heading">A model per task</h3>
                <p className="setting-note">Leave empty to use the provider above. Write provider:model to use another one for a task, for example ollama:qwen3.5:2b for quick suggestions or anthropic:claude-opus-5-5 for agents.</p>
                {TASKS.map(([task, label]) => (
                  <label className="setting-row" key={task}>
                    <span>{label}</span>
                    <input
                      className="text-input"
                      value={ai.taskModels?.[task] ?? ''}
                      placeholder={ai.provider ? `${ai.provider}:${ai.models[ai.provider]}` : 'provider:model'}
                      aria-label={`Model for ${label}`}
                      onChange={(e) => update({ ai: { taskModels: { [task]: e.target.value.trim() } } })}
                    />
                  </label>
                ))}
              </>
            )}
            {section === 'mcp' && (
              <>
                <McpSettings settings={settings} />
                <OutsideAgents />
              </>
            )}
            {section === 'git' && (
              <>
                <p className="setting-note">
                  Pull requests and checks need access to GitHub or GitLab, asked for separately from sign-in. Connecting uses
                  the code host's device sign-in, which needs the client ID of an OAuth app with device flow turned on. The
                  token is kept in the system keychain.
                </p>
                <label className="setting-row">
                  <span>GitHub OAuth app client ID</span>
                  <input className="text-input" value={settings.git.codeHost.github.clientId} onChange={(e) => update({ git: { codeHost: { github: { clientId: e.target.value.trim() } } } })} />
                </label>
                <label className="setting-row">
                  <span>GitLab address</span>
                  <input className="text-input" value={settings.git.codeHost.gitlab.baseUrl} onChange={(e) => update({ git: { codeHost: { gitlab: { baseUrl: e.target.value.trim() } } } })} />
                </label>
                <label className="setting-row">
                  <span>GitLab OAuth application ID</span>
                  <input className="text-input" value={settings.git.codeHost.gitlab.clientId} onChange={(e) => update({ git: { codeHost: { gitlab: { clientId: e.target.value.trim() } } } })} />
                </label>
              </>
            )}
            {section === 'privacy' && (
              <>
                <p className="setting-note">Nothing leaves this computer unless you turn it on. What can leave, and when:</p>
                <table className="privacy-table">
                  <tbody>
                    <tr><td>Account identity</td><td>When you sign in</td><td>{settings.account.server}</td></tr>
                    <tr><td>Settings, history, workspaces, AI conversations</td><td>Only with sync on, end-to-end encrypted</td><td>{settings.sync.enabled ? 'On' : 'Off'}</td></tr>
                    <tr><td>Terminal context</td><td>When you ask the assistant, within the tab's setting</td><td>{ai.provider ?? 'No provider chosen'}</td></tr>
                    <tr><td>Session traffic</td><td>When another device attaches, end-to-end encrypted</td><td>Account panel</td></tr>
                    <tr><td>Usage statistics and crash reports</td><td>Never: Orbit Terminal does not collect them</td><td>Off</td></tr>
                  </tbody>
                </table>
                <p className="setting-note">Secrets you type in settings are kept in the system keychain. Tokens, keys and passwords are masked before saving history, asking AI or syncing.</p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function alertText(message: string) {
  // Small inline result for the local-model test.
  const note = document.createElement('div')
  note.className = 'toast'
  note.textContent = message
  document.body.appendChild(note)
  setTimeout(() => note.remove(), 4000)
}
