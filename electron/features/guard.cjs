// The production guard's question to the main process (RFC 0003): is one of these lines destructive?
const { check } = require('../lib/guard.cjs')

function register({ ipcMain }) {
  ipcMain.handle('guard:check', (_event, lines) => check(lines))
}

module.exports = { register }
