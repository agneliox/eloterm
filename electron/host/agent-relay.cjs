// Passes an approved device's questions about agents to the app, where agents run, and the answers back (RFC 0008,
// RFC 0009). Everything here is refused until the person turns it on, on this computer.
const TIMEOUT_MS = 15000

class AgentRelay {
  constructor(remote, { timeoutMs = TIMEOUT_MS } = {}) {
    this.remote = remote
    this.timeoutMs = timeoutMs
    this.asks = new Map()
    this.next = 1
  }

  enabled() {
    return this.remote.settings().enabled && this.remote.settings().agents === true
  }

  window() {
    return [...this.remote.host.clients].find((c) => c.window)
  }

  // a question from another device
  async ask(channel, message) {
    if (message.t === 'control:list') channel.followsAgents = true
    if (!this.enabled()) {
      if (message.t === 'control:list') return { enabled: false, agents: [] }
      throw new Error('Controlling agents from other devices is off on that computer.')
    }
    const window = this.window()
    if (!window) {
      if (message.t === 'control:list') return { enabled: true, agents: [], closed: true }
      throw new Error('Eloterm is closed on that computer, and agents run in its window.')
    }
    const { rid: _rid, ...request } = message
    const ask = this.next++
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.asks.delete(ask)
        reject(new Error('That computer did not answer in time.'))
      }, this.timeoutMs)
      this.asks.set(ask, { window, resolve, reject, timer })
      window.send({ t: 'control?', ask, request, by: channel.viewer.name })
    })
    return message.t === 'control:list' ? { enabled: true, agents: result } : result
  }

  // from the app on this computer
  handleLocal(client, message) {
    switch (message.t) {
      case 'control:answer': {
        const waiting = this.asks.get(message.ask)
        if (!waiting || waiting.window !== client) return false
        this.asks.delete(message.ask)
        clearTimeout(waiting.timer)
        if (message.ok) waiting.resolve(message.result)
        else waiting.reject(new Error(String(message.error)))
        return true
      }
      case 'control:changed':
        this.tell()
        return true
      case 'control:notice':
        if (this.enabled()) this.remote.notices.add({ ...message.notice, session: 'agents' })
        return true
      case 'control:cancel':
        this.remote.notices.cancel(message.key)
        return true
      default:
        throw new Error(`Unknown request: ${message.t}`)
    }
  }

  // devices looking at the agents ask again; nothing about an agent is in the message itself
  tell() {
    for (const channel of this.remote.channels.values()) if (channel.followsAgents) channel.client?.send({ t: 'control:changed' })
  }
}

module.exports = { AgentRelay }
