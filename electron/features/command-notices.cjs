// Notices for finished commands (RFC 0003): when a command ran for a while and the person is not looking at its
// terminal, a system notification says how it ended; clicking it opens that terminal. Everything stays on this computer.
const { maskSecrets } = require('../lib/secrets.cjs')

const DEFAULT_SECONDS = 30
const COMMAND_LENGTH = 80

function duration(ms) {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return seconds % 60 ? `${minutes} min ${seconds % 60} s` : `${minutes} min`
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 60)} h`
}

// Masked before it is cut, so half a secret never escapes the filters (RFC 0010).
function shortCommand(command) {
  // eslint-disable-next-line no-control-regex
  const text = [...maskSecrets(command).text.replace(/[\s\x00-\x1f\x7f]+/g, ' ').trim()]
  return text.length > COMMAND_LENGTH ? `${text.slice(0, COMMAND_LENGTH - 1).join('')}…` : text.join('')
}

// The notice for a finished command, or null when it should not have one.
function commandNotice({ entry, session, settings }) {
  const { commands, minSeconds } = settings.notifications
  if (!commands || !session || session.private || session.agent) return null
  const wait = Number.isFinite(minSeconds) && minSeconds >= 0 ? minSeconds : DEFAULT_SECONDS
  if (entry.durationMs < wait * 1000) return null
  const failed = entry.exitCode !== null && entry.exitCode !== 0
  const outcome = failed ? 'Failed' : entry.exitCode === 0 ? 'Finished' : 'Ended'
  const time = duration(entry.durationMs)
  // The command goes in the title: some desktops read the body as markup, which would garble "a && b < c".
  return {
    title: entry.command ? `${outcome}: ${shortCommand(entry.command)}` : `A command ${outcome.toLowerCase()}`,
    body: `${failed ? `Exit code ${entry.exitCode} after ${time}` : `Took ${time}`} in ${entry.tabTitle}.`,
  }
}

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
    const notice = commandNotice({ entry, session: getSessions().find((s) => s.id === id), settings: values })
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

module.exports = { register, commandNotice, isLooking }
