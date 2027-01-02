// Following and answering agents from the person's other devices (RFC 0008, RFC 0009). Agents run here, in the app; the
// host passes on what an approved device asks, and only while the person has the switch on. A device can see agents and
// the changes in their folder, allow or skip one step at a time, and stop an agent. It cannot start one, nor choose
// "Always", which widens what runs without asking.
const os = require('node:os')
const git = require('./git.cjs')
const { shortText } = require('../lib/command-notice.cjs')

const KEPT = 10
const DIFF_LIMIT = 60000

class AgentControl {
  constructor({ host, agents, worktrees = null, status = git.status, diff = git.diff }) {
    this.host = host
    this.agents = agents // id -> Agent, oldest first
    this.worktrees = worktrees
    this.status = status
    this.diff = diff
  }

  agent(id) {
    const agent = this.agents.get(String(id))
    if (!agent) throw new Error('That agent is no longer there.')
    return agent
  }

  async handle(request, by) {
    switch (request.t) {
      case 'control:list':
        return [...this.agents.values()].slice(-KEPT).reverse().map((a) => a.describe())
      case 'control:decide': {
        if (!['run', 'skip'].includes(request.decision)) throw new Error('From another device you can allow a step or skip it.')
        if (!this.agent(request.agentId).decide(String(request.approvalId), request.decision, by)) throw new Error('This was already answered.')
        return true
      }
      case 'control:stop':
        this.agent(request.agentId).stop(by)
        return true
      case 'control:changes': {
        const { id, cwd, worktree } = this.agent(request.agentId)
        if (worktree) {
          const files = await this.worktrees.changes(id)
          return { repo: true, own: true, branch: worktree.branch, files: files.slice(0, 200).map((f) => ({ path: f.path, untracked: f.status === 'A', staged: false })) }
        }
        const state = await this.status(cwd)
        return state.repo ? { repo: true, branch: state.branch ?? null, files: state.files.slice(0, 200).map((f) => ({ path: f.path, untracked: f.untracked, staged: f.staged })) } : { repo: false, files: [] }
      }
      case 'control:diff': {
        // the path comes from another device: only files git lists as changed there, never any other file
        const { id, cwd, worktree } = this.agent(request.agentId)
        if (worktree) {
          const { text, cut } = await this.worktrees.diff(id, request.file)
          return { text: text.slice(0, DIFF_LIMIT), cut: cut || text.length > DIFF_LIMIT }
        }
        const file = (await this.status(cwd)).files?.find((f) => f.path === request.file)
        if (!file) throw new Error('That file has no changes now.')
        const text = (await this.diff(cwd, file.path, false)) || (await this.diff(cwd, file.path, true))
        return { text: text.slice(0, DIFF_LIMIT), cut: text.length > DIFF_LIMIT }
      }
      default:
        throw new Error('Not allowed from another device.')
    }
  }

  // every event of an agent: devices that are looking refresh, and the phone hears what needs the person
  onEvent(agent, event) {
    const tell = (message) => this.host.request(message).catch(() => {})
    tell({ t: 'control:changed' })
    const where = `on ${os.hostname()}`
    if (event.type === 'agent-approval') {
      tell({ t: 'control:notice', notice: { key: event.approvalId, title: 'An agent needs you', body: `${event.kind === 'command' ? 'Run: ' : ''}${shortText(event.detail, 120)} (${where})`, urgency: 'high', keep: true } })
    } else if (event.type === 'agent-decided') {
      tell({ t: 'control:cancel', key: event.approvalId })
    } else if (event.type === 'agent-done' && !agent.stoppedBy) {
      tell({ t: 'control:notice', notice: { key: agent.id, title: 'An agent finished', body: `${shortText(agent.goal)} (${where})` } })
    } else if (event.type === 'agent-error') {
      tell({ t: 'control:notice', notice: { key: agent.id, title: 'An agent stopped with an error', body: `${shortText(agent.goal)} (${where})` } })
    }
  }
}

function register({ host, features }) {
  const control = new AgentControl({ host, agents: features.agents, worktrees: features.worktrees })
  features.on('agent', (agent, event) => control.onEvent(agent, event))
  host.on('event', (event) => {
    if (event.t !== 'control?') return
    control.handle(event.request, event.by)
      .then((result) => host.request({ t: 'control:answer', ask: event.ask, ok: true, result }))
      .catch((error) => host.request({ t: 'control:answer', ask: event.ask, ok: false, error: error.message }))
      .catch(() => {})
  })
}

module.exports = { register, AgentControl }
