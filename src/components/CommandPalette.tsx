// The command palette (RFC 0003): one box that finds an action, an open tab, a saved workspace, a profile, a runbook or a
// past command. A past command goes on the line and is not run.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ACTIONS, score } from '../actions'
import { eloterm, shortPath } from '../bus'
import type { Profile, Runbook, SavedWorkspace } from '../types'

export type PaletteTab = { id: string; title: string; folder: string }

type Props = {
  home: string
  tabs: PaletteTab[]
  profiles: Profile[]
  onAction: (id: string) => void
  onTab: (id: string) => void
  onProfile: (profile: Profile) => void
  onWorkspace: (workspace: SavedWorkspace) => void
  onRunbook: (runbook: Runbook) => void
  onCommand: (command: string) => void
  onClose: () => void
}

type Item = { key: string; group: string; label: string; detail?: string; mono?: boolean; run: () => void }
const PER_GROUP = 6

export function CommandPalette({ home, tabs, profiles, onAction, onTab, onProfile, onWorkspace, onRunbook, onCommand, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [workspaces, setWorkspaces] = useState<SavedWorkspace[]>([])
  const [runbooks, setRunbooks] = useState<Runbook[]>([])
  const [commands, setCommands] = useState<{ command: string; cwd: string | null }[]>([])
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const bridge = eloterm()
    bridge?.workspaces.list().then(setWorkspaces).catch(() => {})
    bridge?.runbooks.list().then(setRunbooks).catch(() => {})
  }, [])

  const text = query.trim()
  useEffect(() => {
    let alive = true
    if (text.length < 2) return
    eloterm()?.history.search({ text, limit: 100 }).then((rows) => {
      if (!alive) return
      const seen = new Set<string>()
      setCommands(rows.flatMap((r) => (r.command && !seen.has(r.command) && seen.add(r.command) ? [{ command: r.command, cwd: r.cwd }] : [])).slice(0, PER_GROUP))
    }).catch(() => {})
    return () => { alive = false }
  }, [text])

  const items = useMemo(() => {
    const groups: Item[][] = [
      tabs.map((t) => ({ key: `tab:${t.id}`, group: 'Open tabs', label: t.title, detail: shortPath(t.folder, home), run: () => onTab(t.id) })),
      ACTIONS.map((a) => ({ key: `action:${a.id}`, group: 'Actions', label: a.label, detail: a.keys, run: () => onAction(a.id) })),
      profiles.map((p) => ({ key: `profile:${p.id}`, group: 'Profiles and SSH hosts', label: p.name, detail: p.kind === 'ssh' ? `ssh ${p.user ? `${p.user}@` : ''}${p.host}` : p.shell ?? '', run: () => onProfile(p) })),
      workspaces.map((w) => ({ key: `workspace:${w.id}`, group: 'Workspaces', label: w.name, detail: `${w.tabs.length} ${w.tabs.length === 1 ? 'tab' : 'tabs'}`, run: () => onWorkspace(w) })),
      runbooks.map((r) => ({ key: `runbook:${r.id}`, group: 'Runbooks', label: r.name, detail: `${r.steps.length} ${r.steps.length === 1 ? 'step' : 'steps'}`, run: () => onRunbook(r) })),
      text.length < 2 ? [] : commands.map((c) => ({ key: `command:${c.command}`, group: 'Past commands', label: c.command, detail: shortPath(c.cwd, home), mono: true, run: () => onCommand(c.command) })),
    ]
    if (!text) return [...groups[0], ...groups[1]]
    const ranked = groups.map((group) => group
      .map((item) => ({ item, points: score(text, item.label) * 2 || score(text, `${item.label} ${item.detail ?? ''}`) }))
      .filter((r) => r.points || r.item.mono)
      .sort((a, b) => b.points - a.points)
      .slice(0, PER_GROUP))
    // the group with the best answer comes first; past commands stay last
    return ranked.sort((a, b) => (b[0]?.item.mono ? 0 : b[0]?.points ?? 0) - (a[0]?.item.mono ? 0 : a[0]?.points ?? 0)).flatMap((g) => g.map((r) => r.item))
  }, [text, tabs, profiles, workspaces, runbooks, commands, home, onAction, onTab, onProfile, onWorkspace, onRunbook, onCommand])

  const index = Math.min(selected, items.length - 1)
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, items])

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={onClose}>
      <div className="dialog palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          className="text-input"
          autoFocus
          value={query}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={index >= 0 ? `palette-${index}` : undefined}
          aria-label="Find an action, a tab or a command"
          placeholder="Find an action, a tab, a host or a past command"
          onChange={(e) => { setQuery(e.target.value); setSelected(0) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSelected(Math.min(index + 1, items.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSelected(Math.max(index - 1, 0)) }
            if (e.key === 'Enter') { e.preventDefault(); items[index]?.run() }
            if (e.key === 'Escape') onClose()
            if (e.key === 'Tab') e.preventDefault()
          }}
        />
        <div className="palette-list" id="palette-list" role="listbox" aria-label="Results" ref={listRef}>
          {items.length === 0 && <p className="panel-empty">Nothing matches “{text}”.</p>}
          {items.map((item, i) => (
            <div key={item.key} role="presentation">
              {items[i - 1]?.group !== item.group && <p className="palette-group">{item.group}</p>}
              <button id={`palette-${i}`} role="option" aria-selected={i === index} tabIndex={-1} className="palette-item" onMouseMove={() => setSelected(i)} onClick={item.run}>
                <span className={item.mono ? 'palette-label mono' : 'palette-label'}>{item.label}</span>
                {item.detail && <span className="history-meta">{item.detail}</span>}
              </button>
            </div>
          ))}
        </div>
        <p className="dialog-hint">Enter to choose · ↑ ↓ to move · Esc to close. A past command goes on the line and is not run.</p>
      </div>
    </div>
  )
}
