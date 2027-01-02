// Recordings of terminals (RFC 0015): the list, reading one for the player, deleting, and a masked copy to share. The
// host writes them (electron/host/recorder.cjs); they stay on this device and never sync.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const paths = require('../lib/paths.cjs')
const cast = require('../lib/cast.cjs')

const ID = /^[0-9a-f-]{36}$/

class Recordings {
  constructor(dir = paths.ensure(paths.recordingsDir())) {
    this.dir = dir
    this.known = new Map() // id -> what the list shows, kept while the file has not changed
  }

  file(id) {
    if (!ID.test(String(id))) throw new Error('No such recording.')
    return path.join(this.dir, `${id}.cast`)
  }

  async read(id) {
    const file = this.file(id)
    let text
    try {
      text = await fsp.readFile(file, 'utf8')
    } catch {
      throw new Error('This recording is not there any more.')
    }
    return cast.parse(text)
  }

  async list() {
    const out = []
    for (const name of fs.readdirSync(this.dir)) {
      const id = name.replace(/\.cast$/, '')
      if (!name.endsWith('.cast') || !ID.test(id)) continue
      try {
        const { size, mtimeMs } = fs.statSync(this.file(id))
        let info = this.known.get(id)
        if (info?.size !== size || info?.mtimeMs !== mtimeMs) {
          const { header, events } = await this.read(id)
          info = { id, title: String(header.title || 'Terminal'), startedAt: header.timestamp * 1000, durationMs: Math.round((events.at(-1)?.[0] ?? 0) * 1000), commands: events.filter((e) => e[1] === 'm').length, size, mtimeMs }
          this.known.set(id, info)
        }
        const { mtimeMs: _mtime, ...row } = info
        out.push(row)
      } catch {
        // a file that cannot be read is left alone and not listed
      }
    }
    return out.sort((a, b) => b.startedAt - a.startedAt)
  }

  async delete(id) {
    await fsp.unlink(this.file(id))
    this.known.delete(id)
    return true
  }

  async exportTo(id, target) {
    const { cast: copy, found } = cast.masked(await this.read(id))
    await fsp.writeFile(target, cast.serialize(copy), { mode: 0o600 })
    return { file: target, masked: found }
  }
}

function register({ ipcMain, getWindow }) {
  const recordings = new Recordings()
  ipcMain.handle('recordings:list', () => recordings.list())
  ipcMain.handle('recordings:read', (_event, id) => recordings.read(id))
  ipcMain.handle('recordings:delete', (_event, id) => recordings.delete(id))
  ipcMain.handle('recordings:export', async (_event, id) => {
    const info = (await recordings.list()).find((r) => r.id === id)
    if (!info) throw new Error('This recording is not there any more.')
    const { dialog } = require('electron')
    const day = new Date(info.startedAt).toISOString().slice(0, 10)
    const name = `${info.title.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 60)}-${day}.cast`
    const { canceled, filePath } = await dialog.showSaveDialog(getWindow(), { title: 'Export recording', defaultPath: name, filters: [{ name: 'Terminal recording', extensions: ['cast'] }] })
    return canceled || !filePath ? null : recordings.exportTo(id, filePath)
  })
}

module.exports = { register, Recordings }
