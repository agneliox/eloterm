// How long the computer has not been used, and whether its screen is locked (RFC 0009, phone notices). Electron's own
// figure stays at zero on GNOME under Wayland, so on Linux the desktop is asked first.
const { execFile } = require('node:child_process')

function ask(name, objectPath, method) {
  return new Promise((resolve) => {
    execFile('gdbus', ['call', '--session', '--timeout', '2', '--dest', name, '--object-path', objectPath, '--method', method], { timeout: 3000 }, (error, out) => resolve(error ? null : String(out)))
  })
}

async function idle({ platform = process.platform, call = ask, powerMonitor = require('electron').powerMonitor } = {}) {
  const own = { idleMs: powerMonitor.getSystemIdleTime() * 1000, locked: powerMonitor.getSystemIdleState(1) === 'locked' }
  if (platform !== 'linux') return own
  const [time, gnomeLock, lock] = await Promise.all([
    call('org.gnome.Mutter.IdleMonitor', '/org/gnome/Mutter/IdleMonitor/Core', 'org.gnome.Mutter.IdleMonitor.GetIdletime'),
    call('org.gnome.ScreenSaver', '/org/gnome/ScreenSaver', 'org.gnome.ScreenSaver.GetActive'),
    call('org.freedesktop.ScreenSaver', '/org/freedesktop/ScreenSaver', 'org.freedesktop.ScreenSaver.GetActive'),
  ])
  const ms = /uint64 (\d+)/.exec(time ?? '')?.[1]
  return { idleMs: ms === undefined ? own.idleMs : Number(ms), locked: own.locked || /true/.test(`${gnomeLock} ${lock}`) }
}

module.exports = { idle }
