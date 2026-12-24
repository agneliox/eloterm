import { useState } from 'react'
import type { FormEvent } from 'react'
import {
  Columns2,
  Moon,
  PanelRightClose,
  Plus,
  Search,
  Sun,
  TerminalSquare,
  Trash2,
  X,
} from 'lucide-react'
import './App.css'

const initialLines = [
  { kind: 'muted', text: 'Welcome to Terminal Studio · zsh 5.9' },
  { kind: 'muted', text: 'Workspace: ~/work/orbit / main' },
  { kind: 'prompt', text: 'lhava@studio orbit % git status' },
  { kind: 'output', text: 'On branch main' },
  { kind: 'output', text: 'Your branch is up to date with origin/main.' },
  { kind: 'success', text: 'nothing to commit, working tree clean' },
]

function App() {
  const [tabs, setTabs] = useState(['orbit', 'server'])
  const [activeTab, setActiveTab] = useState('orbit')
  const [lines, setLines] = useState(initialLines)
  const [command, setCommand] = useState('')
  const [dark, setDark] = useState(true)
  const [sidebar, setSidebar] = useState(true)
  const [split, setSplit] = useState(false)

  const runCommand = (event: FormEvent) => {
    event.preventDefault()
    const next = command.trim()
    if (!next) return

    const responses: Record<string, string[]> = {
      'ls': ['src/', 'public/', 'package.json', 'README.md'],
      'pwd': ['/Users/lhava/work/orbit'],
      'git status': ['On branch main', 'nothing to commit, working tree clean'],
      'clear': [],
    }

    if (next === 'clear') {
      setLines([])
    } else {
      setLines((current) => [
        ...current,
        { kind: 'prompt', text: `lhava@studio orbit % ${next}` },
        ...(responses[next] ?? [`command not found: ${next}`]).map((text) => ({
          kind: responses[next] ? 'output' : 'error',
          text,
        })),
      ])
    }
    setCommand('')
  }

  const addTab = () => {
    const name = `shell ${tabs.length + 1}`
    setTabs((current) => [...current, name])
    setActiveTab(name)
  }

  return (
    <main className={dark ? 'app dark' : 'app'}>
      <aside className="rail" aria-label="Workspace navigation">
        <button className="brand-mark" aria-label="Terminal Studio">
          <TerminalSquare size={18} strokeWidth={2.2} />
        </button>
        <div className="rail-spacer" />
        <button className="rail-button active" aria-label="Terminals">
          <TerminalSquare size={18} />
        </button>
        <button className="rail-button" aria-label="Search terminals">
          <Search size={18} />
        </button>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div className="tabs" role="tablist" aria-label="Terminal tabs">
            {tabs.map((tab) => (
              <button
                key={tab}
                role="tab"
                aria-selected={activeTab === tab}
                className={activeTab === tab ? 'tab active' : 'tab'}
                onClick={() => setActiveTab(tab)}
              >
                <span className="tab-dot" />
                <span>{tab}</span>
                {tab !== 'orbit' && (
                  <X
                    size={13}
                    className="tab-close"
                    onClick={(event) => {
                      event.stopPropagation()
                      setTabs((current) => current.filter((item) => item !== tab))
                    }}
                  />
                )}
              </button>
            ))}
            <button className="icon-button add-tab" onClick={addTab} aria-label="New terminal">
              <Plus size={16} />
            </button>
          </div>
          <div className="top-actions">
            <button
              className={split ? 'icon-button active' : 'icon-button'}
              onClick={() => setSplit((current) => !current)}
              aria-label="Split terminal"
              title="Split terminal"
            >
              <Columns2 size={16} />
            </button>
            <button
              className="icon-button"
              onClick={() => setDark((current) => !current)}
              aria-label="Toggle theme"
              title="Toggle theme"
            >
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              className={sidebar ? 'icon-button active' : 'icon-button'}
              onClick={() => setSidebar((current) => !current)}
              aria-label="Toggle process panel"
              title="Toggle process panel"
            >
              <PanelRightClose size={16} />
            </button>
          </div>
        </header>

        <div className="main-grid">
          <section className={split ? 'terminal-area split' : 'terminal-area'}>
            <div className="pane primary-pane">
              <div className="pane-title">
                <span>zsh</span>
                <button
                  className="pane-action"
                  onClick={() => setLines([])}
                  aria-label="Clear terminal"
                  title="Clear terminal"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="terminal-output" aria-live="polite">
                {lines.map((line, index) => (
                  <div className={`line ${line.kind}`} key={`${line.text}-${index}`}>
                    {line.text}
                  </div>
                ))}
              </div>
              <form className="command-line" onSubmit={runCommand}>
                <span className="prompt-mark">lhava@studio orbit %</span>
                <input
                  value={command}
                  onChange={(event) => setCommand(event.target.value)}
                  aria-label="Terminal command"
                  autoComplete="off"
                  spellCheck="false"
                  placeholder="type a command"
                />
              </form>
            </div>

            {split && (
              <div className="pane secondary-pane">
                <div className="pane-title">
                  <span>server</span>
                  <button className="pane-action" onClick={() => setSplit(false)} aria-label="Close split">
                    <X size={14} />
                  </button>
                </div>
                <div className="terminal-output">
                  <div className="line muted">Vite dev server</div>
                  <div className="line success">Local: http://localhost:5173</div>
                  <div className="line output">ready in 184 ms</div>
                </div>
              </div>
            )}
          </section>

          {sidebar && (
            <aside className="process-panel">
              <div className="panel-heading">
                <div>
                  <span className="panel-kicker">Session</span>
                  <h2>Processes</h2>
                </div>
                <span className="live-label">4 active</span>
              </div>

              <div className="process-list">
                <article className="process-row">
                  <span className="process-name"><span className="process-dot running" />vite</span>
                  <span className="process-meta">5173</span>
                </article>
                <article className="process-row">
                  <span className="process-name"><span className="process-dot running" />typescript</span>
                  <span className="process-meta">watch</span>
                </article>
                <article className="process-row">
                  <span className="process-name"><span className="process-dot idle" />git</span>
                  <span className="process-meta">idle</span>
                </article>
                <article className="process-row">
                  <span className="process-name"><span className="process-dot idle" />zsh</span>
                  <span className="process-meta">shell</span>
                </article>
              </div>

              <div className="session-stats">
                <div><span>CPU</span><strong>12%</strong></div>
                <div><span>Memory</span><strong>1.8 GB</strong></div>
                <div><span>Up time</span><strong>42m</strong></div>
              </div>
            </aside>
          )}
        </div>

        <footer className="statusbar">
          <span>main</span>
          <span>zsh</span>
          <span>UTF-8</span>
          <span className="status-spacer" />
          <span>Ln 24, Col 8</span>
        </footer>
      </section>
    </main>
  )
}

export default App
