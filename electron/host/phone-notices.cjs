// Notices on the person's phone (RFC 0009). A notice waits here until it is clear whether the person is at the computer:
// two minutes without the keyboard or mouse, a locked screen or no window mean they are away, and it goes to every
// device that asked for notices; any use of the computer after it was made means they are there, and it is dropped. An
// agent's question is kept instead (`keep`) until it is answered: the person may leave without having seen it.
// The window is asked only while something waits. Devices are approved ones only, and lose notices when removed.
const os = require('node:os')
const { commandNotice } = require('../lib/command-notice.cjs')
const push = require('../lib/push.cjs')

const AWAY_MS = 2 * 60 * 1000
const ASK_MS = 10 * 1000
const GIVE_UP_MS = 4 * 60 * 1000 // a window that never answers does not hold a notice for ever

class PhoneNotices {
  constructor(remote, { send = push.sendPush, allowed = push.knownService, askMs = ASK_MS, now = Date.now } = {}) {
    this.remote = remote
    this.host = remote.host
    this.send = send
    this.allowed = allowed
    this.askMs = askMs
    this.now = now
    this.waiting = []
    this.timer = null
    this.heard = 0 // when the window last answered
  }

  devices() {
    return this.remote.settings().enabled ? this.remote.settings().approved.filter((v) => v.push) : []
  }

  setDevice(id, subscription) {
    const approved = this.remote.settings().approved.map((v) => {
      if (v.id !== id) return v
      const { push: _old, ...rest } = v
      return subscription ? { ...rest, push: subscription } : rest
    })
    this.remote.save({ approved })
    this.remote.notify()
  }

  // requests from an approved device, about itself only
  async handle(viewerId, message) {
    const mine = this.remote.settings().approved.find((v) => v.id === viewerId)
    if (!mine) throw new Error('This device is not allowed.')
    switch (message.t) {
      case 'push:status':
        return { on: Boolean(mine.push), endpoint: mine.push?.endpoint ?? null }
      case 'push:subscribe':
        this.setDevice(viewerId, push.parseSubscription(message.subscription, this.allowed))
        return { on: true }
      case 'push:unsubscribe':
        this.setDevice(viewerId, null)
        return { on: false }
      case 'push:test':
        if (!mine.push) throw new Error('Turn on notifications first.')
        if (await this.deliver(mine, { title: 'Notifications work', body: `From ${os.hostname()}.`, tag: 'test' }) === 'gone') throw new Error('This browser no longer takes notices. Turn them on again.')
        return true
      default:
        throw new Error('Not allowed from another device.')
    }
  }

  commandEnded(session, entry) {
    if (!this.devices().length) return
    const notice = commandNotice({ entry, session: { private: session.privateSession, agent: session.agent }, seconds: this.host.config.noticeSeconds ?? 30, machine: os.hostname() })
    if (notice) this.add({ ...notice, key: entry.id, session: session.id })
  }

  add(notice) {
    if (!this.devices().length) return
    this.waiting.push({ ...notice, at: this.now() })
    this.check()
  }

  cancel(key) {
    this.waiting = this.waiting.filter((n) => n.key !== key)
  }

  check() {
    clearTimeout(this.timer)
    if (!this.waiting.length) return
    const window = [...this.host.clients].find((c) => c.window)
    if (!window) return this.flush()
    const late = this.waiting.filter((n) => this.now() - Math.max(n.at, this.heard) > GIVE_UP_MS)
    if (late.length) {
      this.waiting = this.waiting.filter((n) => !late.includes(n))
      this.sendAll(late)
    }
    window.send({ t: 'presence?' })
    this.timer = setTimeout(() => this.check(), this.askMs)
    this.timer.unref()
  }

  // the window's answer: how long the computer has not been used
  presence({ idleMs, locked }) {
    this.heard = this.now()
    if (locked || idleMs >= AWAY_MS) return this.flush()
    const lastUsed = this.now() - Number(idleMs)
    this.waiting = this.waiting.filter((n) => n.keep || lastUsed <= n.at + 1000)
  }

  flush() {
    clearTimeout(this.timer)
    const list = this.waiting
    this.waiting = []
    this.sendAll(list)
  }

  sendAll(list) {
    for (const notice of list) {
      for (const device of this.devices()) {
        this.deliver(device, { title: notice.title, body: notice.body, tag: notice.key, session: notice.session }, notice.urgency).catch((error) => process.stderr.write(`phone notice not sent: ${error.message}\n`))
      }
    }
  }

  async deliver(device, message, urgency) {
    const result = await this.send(device.push, { ...message, host: this.remote.settings().deviceId }, { urgency })
    if (result === 'gone' && this.remote.settings().approved.some((v) => v.id === device.id && v.push?.endpoint === device.push.endpoint)) this.setDevice(device.id, null)
    return result
  }
}

module.exports = { PhoneNotices, AWAY_MS }
