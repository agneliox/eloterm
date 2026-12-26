// Saved workspaces (RFC 0003, RFC 0009): save the open tabs, splits and folders under a name and open them again later,
// here or on another signed-in device. Private tabs are never saved (RFC 0010).
import { useEffect, useState } from 'react'
import { FolderOpen, Trash2, X } from 'lucide-react'
import { errorText, eloterm, formatDate, shortPath } from '../bus'
import type { SavedWorkspace } from '../types'
import type { SavedLayout } from '../layout'

type Layout = { title: string; private: boolean; profile?: string; panes: { cwd: string | null }[]; layout?: SavedLayout }[]

type Props = {
  home: string
  current: Layout
  syncing: boolean
  onOpen: (workspace: SavedWorkspace) => void
  onClose: () => void
}

export function WorkspacesDialog({ home, current, syncing, onOpen, onClose }: Props) {
  const [list, setList] = useState<SavedWorkspace[]>([])
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const saveable = current.filter((t) => !t.private)
  const terminalCount = saveable.reduce((n, t) => n + t.panes.length, 0)

  useEffect(() => {
    const bridge = eloterm()
    if (!bridge) return
    bridge.workspaces.list().then(setList)
    return bridge.workspaces.onChange(setList)
  }, [])

  const save = () => {
    setError(null)
    eloterm()?.workspaces.save(name, current).then(() => setName('')).catch((e: Error) => setError(errorText(e)))
  }

  return (
    <div className="overlay" role="dialog" aria-label="Workspaces" onMouseDown={onClose}>
      <div className="dialog workspaces-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-heading">
          <h2>Workspaces</h2>
          <button className="pane-action" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="filter-row">
          <input
            className="text-input"
            autoFocus
            value={name}
            placeholder="Name for the open tabs, e.g. api project"
            aria-label="Workspace name"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim()) save()
              if (e.key === 'Escape') onClose()
            }}
          />
          <button className="text-button primary" disabled={!name.trim() || !saveable.length} onClick={save}>Save open tabs</button>
        </div>
        <p className="dialog-hint">
          {saveable.length} {saveable.length === 1 ? 'tab' : 'tabs'} with {terminalCount} {terminalCount === 1 ? 'terminal' : 'terminals'} and their folders
          {saveable.length < current.length ? ' · private tabs are not saved' : ''}
          {syncing ? ' · syncs to your other devices' : ''}
        </p>
        {error && <p className="warning-text">{error}</p>}
        <div className="history-list">
          {list.length === 0 && <p className="panel-empty">No saved workspaces yet.</p>}
          {list.map((w) => (
            <div key={w.id} className="history-row workspace-row">
              <FolderOpen size={14} />
              <span className="workspace-name">{w.name}</span>
              <span className="history-meta">
                {w.tabs.length} {w.tabs.length === 1 ? 'tab' : 'tabs'} · {[...new Set(w.tabs.flatMap((t) => t.panes.map((p) => shortPath(p.cwd, home))))].slice(0, 3).join(', ')} · {formatDate(w.updatedAt)}
              </span>
              {confirmDelete === w.id ? (
                <>
                  <button className="text-button danger" onClick={() => eloterm()?.workspaces.delete(w.id).then(() => setConfirmDelete(null))}>Delete</button>
                  <button className="text-button" onClick={() => setConfirmDelete(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button className="text-button" onClick={() => onOpen(w)}>Open</button>
                  <button className="pane-action" aria-label={`Delete ${w.name}`} title="Delete" onClick={() => setConfirmDelete(w.id)}><Trash2 size={13} /></button>
                </>
              )}
            </div>
          ))}
        </div>
        <p className="dialog-hint">Open adds the workspace's tabs next to the ones already open, each terminal in its saved folder.</p>
      </div>
    </div>
  )
}
