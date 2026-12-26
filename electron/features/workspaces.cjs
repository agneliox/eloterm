// Saved workspaces (RFC 0003, RFC 0009): named layouts of tabs, splits and folders that can be opened again later and
// follow the person through sync. Private tabs are never saved (RFC 0010). A deleted workspace is kept as a marker so
// the deletion reaches other devices.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const paths = require('../lib/paths.cjs')

const MAX = 100

class WorkspaceStore {
  constructor(dataDir = paths.ensure(paths.dataDir()), onChange = () => {}) {
    this.file = path.join(dataDir, 'workspaces.json')
    this.onChange = onChange
  }

  all() {
    try {
      const list = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }

  list() {
    return this.all().filter((w) => !w.deleted).sort((a, b) => a.name.localeCompare(b.name))
  }

  write(list) {
    fs.writeFileSync(this.file, JSON.stringify(list), { mode: 0o600 })
    this.onChange()
  }

  // Saves a layout under a name; the same name replaces the earlier one.
  save(name, tabs) {
    const clean = String(name || '').trim().slice(0, 80)
    if (!clean) throw new Error('Give the workspace a name.')
    const layout = normalise(tabs)
    if (!layout.length) throw new Error('There is nothing to save: private tabs are never saved.')
    const list = this.all()
    const existing = list.find((w) => !w.deleted && w.name.toLowerCase() === clean.toLowerCase())
    const entry = { id: existing?.id ?? crypto.randomUUID(), name: clean, tabs: layout, updatedAt: Date.now() }
    this.write([entry, ...list.filter((w) => w.id !== entry.id)].slice(0, MAX * 2))
    return entry
  }

  delete(id) {
    const list = this.all()
    if (!list.some((w) => w.id === id && !w.deleted)) return false
    this.write(list.map((w) => (w.id === id ? { id, deleted: true, updatedAt: Date.now() } : w)))
    return true
  }

  // Newer wins, deletions included (RFC 0009).
  applyRemote(entry) {
    if (!entry || typeof entry.id !== 'string') return false
    const list = this.all()
    const local = list.find((w) => w.id === entry.id)
    if (local && (local.updatedAt || 0) >= (entry.updatedAt || 0)) return false
    const incoming = entry.deleted ? { id: entry.id, deleted: true, updatedAt: entry.updatedAt } : { id: entry.id, name: String(entry.name).slice(0, 80), tabs: normalise(entry.tabs), updatedAt: entry.updatedAt }
    this.write([incoming, ...list.filter((w) => w.id !== entry.id)])
    return true
  }

  changedSince(time) {
    return this.all().filter((w) => (w.updatedAt || 0) > time)
  }
}

// Keeps only what a workspace needs: titles, the profile a tab was opened with (an SSH host, say), one folder per pane
// (at most eight panes per tab) and how the panes share the tab (RFC 0003).
const MAX_PANES = 8

function normalise(tabs) {
  if (!Array.isArray(tabs)) return []
  return tabs
    .filter((t) => t && !t.private && Array.isArray(t.panes) && t.panes.length)
    .slice(0, 50)
    .map((t) => {
      const panes = t.panes.slice(0, MAX_PANES).map((p) => ({ cwd: typeof p?.cwd === 'string' && p.cwd ? p.cwd : null }))
      const layout = cleanLayout(t.layout, panes.length)
      return {
        title: String(t.title || 'shell').slice(0, 80),
        ...(typeof t.profile === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(t.profile) ? { profile: t.profile } : {}),
        panes,
        ...(layout ? { layout } : {}),
      }
    })
}

// A saved layout names each pane by its place in `panes`, once each; anything else is dropped and the panes open side by
// side. It can arrive through sync, so only the known shape is kept.
function cleanLayout(layout, count) {
  const seen = new Set()
  const clean = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > MAX_PANES) return null
    if ('pane' in node) {
      if (!Number.isInteger(node.pane) || node.pane < 0 || node.pane >= count || seen.has(node.pane)) return null
      seen.add(node.pane)
      return { pane: node.pane }
    }
    if ((node.dir !== 'row' && node.dir !== 'column') || !Array.isArray(node.children) || node.children.length < 2 || node.children.length > MAX_PANES) return null
    if (!Array.isArray(node.sizes) || node.sizes.length !== node.children.length || !node.sizes.every((n) => typeof n === 'number' && n > 0 && n <= 1)) return null
    const children = node.children.map((c) => clean(c, depth + 1))
    return children.every(Boolean) ? { dir: node.dir, children, sizes: [...node.sizes] } : null
  }
  const result = clean(layout, 0)
  return result && seen.size === count ? result : null
}

function register({ ipcMain, send, features }) {
  const store = new WorkspaceStore(undefined, () => send('workspaces:changed', store.list()))
  features.workspaces = store
  ipcMain.handle('workspaces:list', () => store.list())
  ipcMain.handle('workspaces:save', (_event, name, tabs) => store.save(name, tabs))
  ipcMain.handle('workspaces:delete', (_event, id) => store.delete(id))
}

module.exports = { register, WorkspaceStore, normalise }
