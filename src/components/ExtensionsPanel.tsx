// VS Code extensions (RFC 0011): search Open VSX, see whether an extension works in Eloterm before installing it,
// install from a .vsix file, turn extensions on and off, run their commands, open their terminal profiles and read
// their output. Searching and installing contact the registry named here, only when the person asks (RFC 0010).
import { useEffect, useState } from 'react'
import { BadgeCheck, FileUp, Play, Power, RefreshCw, Search, TerminalSquare, Trash2 } from 'lucide-react'
import { errorText, eloterm } from '../bus'
import type { Compatibility, ExtensionsStatus, RegistryDetails, RegistryExtension } from '../types'

type Props = { status: ExtensionsStatus | null; showOutput: string | null; onShowOutput: (channel: string | null) => void }

const VERDICT: Record<Compatibility['verdict'], string> = { works: 'Works', partial: 'Works in part', none: 'Does not work in Eloterm' }

function CompatNote({ compat }: { compat: Compatibility }) {
  return (
    <div className="compat">
      <span className={`compat-badge compat-${compat.verdict}`}>{VERDICT[compat.verdict]}</span>
      {compat.works.length > 0 && <p className="setting-note">Adds {compat.works.join(', ')}.</p>}
      {compat.missing.length > 0 && <p className="setting-note">Not in Eloterm: {compat.missing.join(', ')}.</p>}
      {compat.runsCode && <p className="setting-note">Runs its own code with your permissions, in a separate process.</p>}
    </div>
  )
}

export function ExtensionsPanel({ status, showOutput, onShowOutput }: Props) {
  const bridge = eloterm()!
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<RegistryExtension[] | null>(null)
  const [details, setDetails] = useState<RegistryDetails | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [output, setOutput] = useState('')
  const [confirmFile, setConfirmFile] = useState(false)
  const registryHost = status ? new URL(status.registry).host : 'open-vsx.org'

  const act = async <T,>(name: string, run: () => Promise<T>) => {
    setBusy(name)
    setError(null)
    try {
      return await run()
    } catch (e) {
      setError(errorText(e as Error))
      return null
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    if (!showOutput) return
    let live = true
    const read = () => bridge.extensions.output(showOutput).then((text) => live && setOutput(text)).catch(() => {})
    read()
    const timer = setInterval(read, 1000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [bridge, showOutput])

  const search = () => act('search', () => bridge.extensions.search(query)).then((r) => r && setResults(r))
  const installed = status?.installed ?? []
  const isInstalled = (id: string) => installed.some((e) => e.id === id)

  return (
    <aside className="side-panel extensions-panel" aria-label="Extensions">
      <div className="panel-heading">
        <div><span className="panel-kicker">VS Code extensions</span><h2>Extensions</h2></div>
        <button className="pane-action" title="Install from a .vsix file" aria-label="Install from a .vsix file" onClick={() => setConfirmFile(true)}><FileUp size={15} /></button>
      </div>
      <div className="panel-body">
        {error && <p className="panel-error">{error}</p>}
        {status?.error && (
          <div className="panel-section">
            <p className="panel-error">{status.error}</p>
            <button className="text-button" onClick={() => act('restart', () => bridge.extensions.restart())}><RefreshCw size={12} /> Start extensions again</button>
          </div>
        )}
        {confirmFile && (
          <div className="agent-approval">
            <p className="panel-kicker">From a file</p>
            <p className="setting-note">A file's source is unknown: Eloterm cannot check who made it. Its code runs with your permissions.</p>
            <div className="row-actions">
              <button className="text-button primary" disabled={Boolean(busy)} onClick={() => { setConfirmFile(false); act('file', () => bridge.extensions.installFile()) }}>Choose a .vsix file</button>
              <button className="text-button" onClick={() => setConfirmFile(false)}>Cancel</button>
            </div>
          </div>
        )}

        {(status?.wanted.length ?? 0) > 0 && (
          <section className="panel-section">
            <h3>From your other devices</h3>
            <p className="setting-note">Installed on another device you sync with. Each is downloaded from {registryHost} when you choose it.</p>
            {status!.wanted.map((id) => (
              <div className="setting-row" key={id}>
                <span>{id}</span>
                <button className="text-button" disabled={Boolean(busy)} onClick={() => act(`install-${id}`, () => bridge.extensions.details(id)).then((d) => d && setDetails(d))}>Details</button>
              </div>
            ))}
          </section>
        )}

        <section className="panel-section">
          <h3>Find on Open VSX</h3>
          <div className="filter-row">
            <input className="text-input" value={query} placeholder="Theme, tool or MCP server" aria-label="Search Open VSX" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && query.trim()) search() }} />
            <button className="pane-action" aria-label="Search" title="Search" disabled={!query.trim() || Boolean(busy)} onClick={search}><Search size={14} /></button>
          </div>
          <p className="setting-note">Searches {registryHost}, the open registry. Extensions licensed for Microsoft's VS Code only are never offered.</p>
          {busy === 'search' && <p className="setting-note">Searching…</p>}
          {results && results.length === 0 && <p className="panel-empty">Nothing found.</p>}
          {details && (
            <div className="extension-details">
              <div className="setting-row">
                <strong>{details.displayName}</strong>
                <span className="history-meta">{details.version}</span>
              </div>
              <p className="setting-note">
                by {details.publisher} {details.verified ? <><BadgeCheck size={12} aria-label="verified" /> verified by Open VSX</> : '(publisher not verified)'}
                {details.license ? ` · ${details.license}` : ''}
              </p>
              <p className="setting-note">{details.description}</p>
              {details.compat ? <CompatNote compat={details.compat} /> : <p className="setting-note">Its package.json could not be read, so whether it works is unknown.</p>}
              <div className="row-actions">
                <button
                  className="text-button primary"
                  disabled={Boolean(busy) || details.compat?.verdict === 'none' || isInstalled(details.id)}
                  onClick={() => act('install', () => bridge.extensions.install(details.id)).then((r) => r && setDetails(null))}
                >
                  {isInstalled(details.id) ? 'Installed' : busy === 'install' ? 'Installing…' : 'Install'}
                </button>
                <button className="text-button" onClick={() => setDetails(null)}>Close</button>
              </div>
            </div>
          )}
          {results?.map((r) => (
            <button key={r.id} className="extension-result" disabled={Boolean(busy)} onClick={() => act(`details-${r.id}`, () => bridge.extensions.details(r.id)).then((d) => d && setDetails(d))}>
              <span className="extension-name">{r.displayName}{r.verified && <BadgeCheck size={12} aria-label="verified" />}</span>
              <span className="setting-note">{r.description}</span>
            </button>
          ))}
        </section>

        <section className="panel-section">
          <h3>Installed</h3>
          {installed.length === 0 && <p className="panel-empty">No extensions yet. Colour themes appear in Settings → Appearance once installed.</p>}
          {installed.map((e) => {
            const commands = status!.commands.filter((c) => c.extension === e.id)
            const profiles = status!.profiles.filter((p) => p.extension === e.id)
            const outputs = status!.outputs.filter((o) => o.extension === e.id)
            const themes = status!.themes.filter((t) => t.extension === e.id)
            return (
              <div className="extension-installed" key={e.id}>
                <div className="setting-row">
                  <span className="extension-name">{e.name} <span className="history-meta">{e.version}</span></span>
                  <span className={`compat-badge compat-${e.compat.verdict}`}>{VERDICT[e.compat.verdict]}</span>
                </div>
                <p className="setting-note">
                  {e.source.kind === 'file' ? 'from a file' : `from ${registryHost}${e.source.verified ? ', verified publisher' : ''}`}
                  {' · '}{!e.enabled ? 'off' : !e.compat.runsCode ? 'ready' : ({ active: 'running', idle: 'waiting to be used', activating: 'starting', failed: 'failed to start', off: 'off' } as const)[e.state]}
                  {themes.length > 0 && ` · ${themes.length} ${themes.length === 1 ? 'theme' : 'themes'}`}
                </p>
                {e.error && <p className="panel-error">{e.error}</p>}
                {e.enabled && commands.map((c) => (
                  <div className="setting-row" key={c.command}>
                    <span>{c.category ? `${c.category}: ` : ''}{c.title}</span>
                    <button className="pane-action" title={`Run ${c.title}`} aria-label={`Run ${c.title}`} onClick={() => act(`run-${c.command}`, () => bridge.extensions.run(c.command))}><Play size={12} /></button>
                  </div>
                ))}
                {e.enabled && profiles.map((p) => (
                  <div className="setting-row" key={p.id}>
                    <span>{p.title}</span>
                    <button className="pane-action" title={`Open ${p.title}`} aria-label={`Open ${p.title}`} onClick={() => act(`profile-${p.id}`, () => bridge.extensions.openProfile(p.id))}><TerminalSquare size={12} /></button>
                  </div>
                ))}
                <div className="row-actions">
                  <button className="text-button" disabled={Boolean(busy)} onClick={() => act(`toggle-${e.id}`, () => bridge.extensions.setEnabled(e.id, !e.enabled))}><Power size={12} /> {e.enabled ? 'Turn off' : 'Turn on'}</button>
                  {outputs.map((o) => <button key={o.channel} className="text-button" onClick={() => onShowOutput(showOutput === o.channel ? null : o.channel)}>{o.name}</button>)}
                  <button className="pane-action" title="Uninstall" aria-label={`Uninstall ${e.name}`} disabled={Boolean(busy)} onClick={() => act(`remove-${e.id}`, () => bridge.extensions.uninstall(e.id))}><Trash2 size={13} /></button>
                </div>
              </div>
            )
          })}
          {(status?.problems.length ?? 0) > 0 && status!.problems.map((p) => <p className="panel-error" key={p.extension + p.error}>{p.extension}: {p.error}</p>)}
          {status?.outputs.some((o) => !o.extension) && <button className="link-button" onClick={() => onShowOutput(showOutput === 'eloterm:host' ? null : 'eloterm:host')}>Extension host log</button>}
        </section>

        {showOutput && (
          <section className="panel-section">
            <div className="setting-row">
              <h3>{status?.outputs.find((o) => o.channel === showOutput)?.name ?? 'Output'}</h3>
              <button className="text-button" onClick={() => onShowOutput(null)}>Close</button>
            </div>
            <pre className="extension-output">{output || 'Nothing yet.'}</pre>
          </section>
        )}
      </div>
    </aside>
  )
}
