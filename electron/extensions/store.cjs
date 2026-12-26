// Installed extensions (RFC 0011): unpacked from .vsix files into the data folder, one folder per extension, with an
// index of what is installed, where it came from and whether it is turned on. Nothing here runs extension code; the
// extension host does that (electron/extensions/host.cjs).
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const zip = require('./zip.cjs')
const { compatibility, contributions } = require('./manifest.cjs')
const { convertTheme } = require('./themes.cjs')

// Replaces %key% strings with the package's own English texts (package.nls.json).
function localize(value, nls) {
  if (typeof value === 'string') {
    const m = /^%([^%]+)%$/.exec(value)
    if (!m || !nls) return value
    const found = nls[m[1]]
    return typeof found === 'string' ? found : found?.message ?? value
  }
  if (Array.isArray(value)) return value.map((v) => localize(v, nls))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, localize(v, nls)]))
  return value
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

// Reads a .vsix in memory: the manifest (localized), its compatibility, and the files under extension/.
function readPackage(buffer) {
  const files = zip.entries(buffer)
  const byName = new Map(files.map((f) => [f.name, f]))
  const manifestEntry = byName.get('extension/package.json')
  if (!manifestEntry) throw new Error('This is not a VS Code extension package (no extension/package.json).')
  let manifest
  try {
    manifest = JSON.parse(manifestEntry.read().toString('utf8'))
  } catch {
    throw new Error('The extension\'s package.json cannot be read.')
  }
  const nlsEntry = byName.get('extension/package.nls.json')
  const nls = nlsEntry ? (() => { try { return JSON.parse(nlsEntry.read().toString('utf8')) } catch { return null } })() : null
  manifest = localize(manifest, nls)
  return { manifest, compat: compatibility(manifest), files: files.filter((f) => f.name.startsWith('extension/')) }
}

class ExtensionStore {
  constructor(dir) {
    this.dir = dir
    this.indexFile = path.join(dir, 'extensions.json')
  }

  index() {
    return readJson(this.indexFile, [])
  }

  saveIndex(list) {
    fs.mkdirSync(this.dir, { recursive: true })
    fs.writeFileSync(this.indexFile, JSON.stringify(list, null, 2), { mode: 0o600 })
  }

  get(id) {
    return this.index().find((e) => e.id === id) ?? null
  }

  manifest(entry) {
    return readJson(path.join(this.dir, entry.dir, 'package.json'), null)
  }

  // Unpacks a package and records it. `source` says where it came from: { kind: 'open-vsx', verified, sha256 } or
  // { kind: 'file', file }. An extension that does not work in Eloterm is refused, with the reason.
  install(buffer, source = { kind: 'file' }) {
    const { manifest, compat, files } = readPackage(buffer)
    if (compat.verdict === 'none') throw new Error(`${manifest.displayName || compat.id} does not work in Eloterm: ${compat.missing.join(', ') || 'it adds nothing a terminal can use'}.`)
    const version = String(manifest.version || '0.0.0').replace(/[^0-9A-Za-z.+-]/g, '')
    const folder = `${compat.id}-${version}`
    const target = path.join(this.dir, folder)
    const temporary = path.join(this.dir, `.installing-${crypto.randomUUID()}`)
    fs.mkdirSync(temporary, { recursive: true })
    try {
      for (const file of files) {
        const relative = file.name.slice('extension/'.length)
        if (!relative) continue
        const destination = path.join(temporary, relative)
        if (!destination.startsWith(temporary + path.sep)) throw new Error(`The package has an unsafe file name: ${file.name}`)
        fs.mkdirSync(path.dirname(destination), { recursive: true })
        fs.writeFileSync(destination, file.read())
      }
      // the localized manifest replaces the package's own, so %key% texts read in English everywhere
      fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify(manifest, null, 2))
      fs.rmSync(target, { recursive: true, force: true })
      fs.renameSync(temporary, target)
    } catch (error) {
      fs.rmSync(temporary, { recursive: true, force: true })
      throw error
    }
    const before = this.get(compat.id)
    if (before && before.dir !== folder) fs.rmSync(path.join(this.dir, before.dir), { recursive: true, force: true })
    const entry = {
      id: compat.id,
      name: manifest.displayName || manifest.name,
      publisher: manifest.publisher,
      version,
      description: manifest.description || '',
      dir: folder,
      enabled: before ? before.enabled : true,
      source,
      compat,
      installedAt: Date.now(),
    }
    this.saveIndex([...this.index().filter((e) => e.id !== compat.id), entry])
    return entry
  }

  uninstall(id) {
    const entry = this.get(id)
    if (!entry) return false
    fs.rmSync(path.join(this.dir, entry.dir), { recursive: true, force: true })
    this.saveIndex(this.index().filter((e) => e.id !== id))
    return true
  }

  setEnabled(id, enabled) {
    const list = this.index()
    const entry = list.find((e) => e.id === id)
    if (!entry) throw new Error('That extension is not installed.')
    entry.enabled = Boolean(enabled)
    this.saveIndex(list)
    return entry
  }

  // What the turned-on extensions add, for the window and the extension host.
  contributions() {
    const result = { themes: [], profiles: [], keybindings: [], commands: [], configuration: [], errors: [] }
    for (const entry of this.index().filter((e) => e.enabled)) {
      const folder = path.join(this.dir, entry.dir)
      const manifest = this.manifest(entry)
      if (!manifest) continue
      const parts = contributions(manifest)
      for (const theme of parts.themes || []) {
        try {
          result.themes.push({ ...convertTheme(theme, folder, entry.id), extension: entry.id })
        } catch (error) {
          result.errors.push({ extension: entry.id, error: `theme ${theme.label || theme.path}: ${error.message}` })
        }
      }
      for (const profile of parts['terminal.profiles'] || []) {
        if (profile?.id && profile?.title) result.profiles.push({ extension: entry.id, id: String(profile.id), title: String(profile.title) })
      }
      for (const binding of [].concat(parts.keybindings || [])) {
        if (binding?.command && (binding.key || binding[process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'])) {
          result.keybindings.push({ extension: entry.id, command: String(binding.command), key: String(binding[process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'] || binding.key), when: binding.when || null })
        }
      }
      for (const command of [].concat(parts.commands || [])) {
        if (command?.command) result.commands.push({ extension: entry.id, command: String(command.command), title: String(command.title || command.command), category: command.category ? String(command.category) : null })
      }
      for (const section of [].concat(parts.configuration || [])) {
        for (const [key, schema] of Object.entries(section?.properties || {})) {
          result.configuration.push({ extension: entry.id, key, default: schema?.default, description: String(schema?.markdownDescription || schema?.description || '') })
        }
      }
    }
    return result
  }
}

module.exports = { ExtensionStore, readPackage, localize }
