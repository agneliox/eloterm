// Notices for finished commands (RFC 0003): when a command ran for a while and the person is not looking at its
// terminal, a system notification says how it ended; clicking it opens that terminal. Everything stays on this computer.
const { commandNotice, noticeSeconds } = require('../lib/command-notice.cjs')

// The window saves its layout as it changes, so the open tab is known here without asking the page.
function isLooking(sessionId, window, workspace) {
  if (!window || window.isDestroyed() || !window.isFocused()) return false
  const open = workspace?.tabs?.find((t) => t.id === workspace.activeTab)
  return !open || open.panes.includes(sessionId)
}

function register({ settings, features, getSessions, getWindow, showWindow, emitHostEvent, Notification = require('electron').Notification }) {
  const shown = new Set() // kept until closed: a collected notification no longer hears its click
  features.on('command', ({ id, entry }) => {
    const values = settings.get()
    if (!values.notifications.commands) return
    const notice = commandNotice({ entry, session: getSessions().find((s) => s.id === id), seconds: noticeSeconds(values) })
    if (!notice || isLooking(id, getWindow(), values.workspace) || !Notification.isSupported()) return
    const notification = new Notification(notice)
    shown.add(notification)
    notification.on('close', () => shown.delete(notification))
    notification.on('click', () => {
      shown.delete(notification)
      showWindow()
      emitHostEvent({ t: 'show-session', id })
    })
    notification.show()
  })
}

module.exports = { register, isLooking }
