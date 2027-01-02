// The ports the person's terminals listen on (RFC 0003): which tab, and a way to stop the program.
const { listPorts } = require('../lib/ports.cjs')

function register({ ipcMain, host }) {
  const list = async () => listPorts((await host.request({ t: 'list' })).filter((s) => !s.exited))
  ipcMain.handle('ports:list', list)
  // The list on screen may be seconds old, so the process is stopped only if it still listens there, in that terminal.
  ipcMain.handle('ports:stop', async (_event, wanted) => {
    const row = (await list()).find((p) => p.port === wanted?.port && p.pid === wanted?.pid && p.sessionId === wanted?.sessionId)
    if (!row) throw new Error('That program is no longer listening on this port.')
    process.kill(row.pid, 'SIGTERM')
    return true
  })
}

module.exports = { register }
