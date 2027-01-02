// Agents (RFC 0008): a task in words carried out in steps, in a terminal tab of its own. The agent proposes commands
// and tool calls; each one goes through the approval rules (policy.cjs) and, when they say so, waits for the person's
// Run, Skip or Always. Commands run visibly in the agent's own session through the host. Every action is logged to
// agent-log.jsonl so it can be read back. What commands print is data for the model, never instructions (RFC 0010).
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const paths = require('../lib/paths.cjs')
const { maskSecrets } = require('../lib/secrets.cjs')
const { stripAnsi } = require('../lib/osc.cjs')
const { classify, programsOf } = require('./policy.cjs')
const { validateInput, friendlyError } = require('./providers.cjs')
const { wrapData } = require('./prompts.cjs')
const { inside } = require('../features/worktrees.cjs')

const MAX_TURNS = 40
const SENSITIVE = /(^|\/)(\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.password-store|\.local\/share\/keyrings)(\/|$)|(^|\/)\.env(\.|$)|id_(rsa|ed25519|ecdsa)|\.pem$|\.key$|credentials/i

const BUILT_IN_TOOLS = [
  {
    name: 'run_command',
    description: 'Run one shell command in the agent\'s terminal and get its exit code and the end of its output. The person sees every command; some ask for their approval first.',
    input_schema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The command line to run.' },
        reason: { type: 'string', description: 'One short sentence: why this command, shown to the person.' },
      },
      required: ['command', 'reason'],
    },
  },
  {
    name: 'read_file',
    description: 'Read a text file (up to 100 KB). Paths are relative to the terminal\'s folder.',
    input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  {
    name: 'load_skill',
    description: 'Load the full instructions of one of the available skills by name.',
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
]

function log(entry) {
  try {
    fs.appendFileSync(paths.agentLog(), `${JSON.stringify({ at: Date.now(), ...entry })}\n`, { mode: 0o600 })
  } catch {
    // the log is a convenience; a full disk must not stop the agent
  }
}

class Agent {
  constructor({ goal, cwd, settings, host, mcp, skills, send, newConversation, system, id = crypto.randomUUID(), worktree = null }) {
    this.id = id
    this.sessionId = crypto.randomUUID()
    this.goal = goal
    this.cwd = cwd || os.homedir()
    this.worktree = worktree // the agent's own copy of the repository, when it has one
    this.settings = settings
    this.host = host
    this.mcp = mcp
    this.skills = skills
    this.send = send
    this.newConversation = newConversation
    this.system = system
    this.controller = new AbortController()
    this.pending = new Map() // approvalId -> { resolve, kind, detail, reason }
    this.steps = []
    this.startedAt = Date.now()
    this.summary = null
    this.failed = null
    this.stoppedBy = null
    this.allowedPrograms = new Set()
    this.stopped = false
  }

  emit(event) {
    this.send({ ...event, agentId: this.id })
  }

  step(kind, text, extra = {}) {
    const step = { kind, text, ...extra }
    this.steps = [...this.steps, step].slice(-100)
    log({ agentId: this.id, type: 'step', ...step })
    this.emit({ type: 'agent-step', step })
  }

  // what the person's other devices see (RFC 0008)
  describe() {
    const [asked] = this.pending
    return {
      id: this.id,
      sessionId: this.sessionId,
      goal: this.goal,
      cwd: this.cwd,
      startedAt: this.startedAt,
      status: this.failed ? 'error' : this.stopped ? 'done' : asked ? 'waiting' : 'working',
      approval: asked ? { approvalId: asked[0], kind: asked[1].kind, detail: asked[1].detail, reason: asked[1].reason } : null,
      steps: this.steps,
      summary: this.failed ?? this.summary,
    }
  }

  async start() {
    await this.host.request({
      t: 'create',
      // with the sandbox on, the agent's shell can write only in its folder and has no network (RFC 0008)
      options: { id: this.sessionId, cwd: this.cwd, name: `Agent: ${this.goal.slice(0, 32)}`, agent: true, integration: true, sandbox: Boolean(this.settings.get().ai.agentSandbox) },
    })
    log({ agentId: this.id, type: 'start', goal: this.goal, cwd: this.worktree?.from ?? this.cwd, worktree: this.worktree?.path, sessionId: this.sessionId, mode: this.settings.get().ai.approvalMode, sandbox: Boolean(this.settings.get().ai.agentSandbox) })
    this.run().catch((error) => {
      const message = friendlyError(error)
      if (!this.stopped) this.failed = message
      log({ agentId: this.id, type: 'error', message })
      this.emit({ type: 'agent-error', message })
    })
    return { agentId: this.id, sessionId: this.sessionId }
  }

  async run() {
    const mcpTools = await this.mcp.tools().catch(() => [])
    const tools = [...BUILT_IN_TOOLS, ...mcpTools]
    const conversation = await this.newConversation({ system: this.system, tools })
    conversation.addUser(this.goal)
    // give the shell a moment to print its first prompt, so its integration is ready
    await new Promise((r) => setTimeout(r, 700))
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      if (this.stopped) return
      const reply = await conversation.turn({ signal: this.controller.signal })
      if (this.stopped) return
      if (reply.text.trim()) this.step('thought', reply.text.trim())
      if (reply.stop === 'refusal') {
        this.finish('The model declined this task.')
        return
      }
      if (!reply.toolCalls.length) {
        this.finish(reply.text.trim() || 'Done.')
        return
      }
      const results = []
      for (const call of reply.toolCalls) {
        if (this.stopped) return
        const tool = tools.find((t) => t.name === call.name)
        const problem = tool ? validateInput(tool, call.input) : `There is no tool called ${call.name}.`
        if (problem) {
          results.push({ id: call.id, name: call.name, content: `Error: ${problem} Send the tool call again with a complete input.`, isError: true })
          continue
        }
        results.push({ id: call.id, name: call.name, ...(await this.useTool(tool, call.input)) })
      }
      conversation.addToolResults(results)
    }
    this.finish(`Stopped after ${MAX_TURNS} steps. Start a new agent to carry on.`)
  }

  finish(summary) {
    if (this.stopped) return
    this.stopped = true
    this.summary = summary
    log({ agentId: this.id, type: 'done', summary })
    this.emit({ type: 'agent-done', summary })
  }

  async useTool(tool, input) {
    if (tool.name === 'run_command') return this.runCommand(input.command, input.reason)
    if (tool.name === 'read_file') return this.readFile(input.path)
    if (tool.name === 'load_skill') {
      const skill = this.skills.load(this.cwd, input.name)
      if (!skill) return { content: `No skill called ${input.name}.`, isError: true }
      this.step('tool', `Loaded the skill ${skill.name}`)
      return { content: wrapData(`skill ${skill.name}`, `${skill.body}\n\nFiles next to SKILL.md (in ${path.dirname(skill.path)}): ${skill.files.join(', ') || 'none'}`) }
    }
    if (tool.mcp) return this.callMcp(tool, input)
    return { content: 'Unknown tool.', isError: true }
  }

  async approve(kind, detail, reason) {
    const approvalId = crypto.randomUUID()
    log({ agentId: this.id, type: 'approval-asked', kind, detail, reason })
    const decision = await new Promise((resolve) => {
      this.pending.set(approvalId, { resolve, kind, detail, reason })
      this.emit({ type: 'agent-approval', approvalId, kind, detail, reason })
    })
    log({ agentId: this.id, type: 'approval', kind, detail, decision })
    return decision
  }

  // `by` names another device of the person; without it the answer came from this computer
  decide(approvalId, decision, by = null) {
    const asked = this.pending.get(approvalId)
    if (!asked) return false
    this.pending.delete(approvalId)
    if (by) this.step('tool', `${decision === 'skip' ? 'Skipped' : 'Allowed'} from ${by}`)
    this.emit({ type: 'agent-decided', approvalId })
    asked.resolve(decision)
    return true
  }

  // The folder "Allow in this folder" means: an agent working on a copy of a repository inside it gets its copy instead.
  allowedFolder(ai) {
    const folder = ai.allowedFolder && path.resolve(ai.allowedFolder.replace(/^~(?=$|\/)/, os.homedir()))
    return folder && this.worktree && inside(folder, this.worktree.root) ? this.worktree.path : folder
  }

  async runCommand(command, reason) {
    const ai = this.settings.get().ai
    const verdict = classify(command, {
      mode: ai.approvalMode,
      cwd: this.cwd,
      folder: this.allowedFolder(ai),
      networkAllow: ai.networkAllow,
      allowedPrograms: this.allowedPrograms,
    })
    if (verdict.decision === 'ask') {
      const decision = await this.approve('command', command, `${reason ? `${reason} ` : ''}(${verdict.reason})`)
      if (this.stopped) return { content: 'The agent was stopped.', isError: true }
      if (decision === 'skip') {
        this.step('skipped', command)
        return { content: 'The person chose not to run this command. Do not run it again; continue another way or explain what you need.', isError: true }
      }
      // "Always" remembers these programs for the rest of this agent; the always-ask rules still apply to them
      if (decision === 'always') for (const p of programsOf(command)) this.allowedPrograms.add(p)
    }
    this.step('command', command)
    let entry
    try {
      entry = await this.host.request({ t: 'run', id: this.sessionId, command, timeoutMs: 10 * 60 * 1000 })
    } catch (error) {
      this.step('result', error.message, { exitCode: null })
      return { content: `The command could not run: ${error.message}`, isError: true }
    }
    if (entry.cwd) this.cwd = entry.cwd
    const output = maskSecrets(stripAnsi(entry.outputTail || '').slice(-8000)).text
    const last = output.trim().split('\n').slice(-3).join('\n')
    this.step('result', last || '(no output)', { exitCode: entry.exitCode })
    return { content: `Exit code: ${entry.exitCode}\nFolder: ${entry.cwd || this.cwd}\n${wrapData('command output', output || '(no output)')}` }
  }

  async readFile(file) {
    const target = path.resolve(this.cwd, file.replace(/^~(?=$|\/)/, os.homedir()))
    const ai = this.settings.get().ai
    const root = ai.approvalMode === 'folder' && ai.allowedFolder ? this.allowedFolder(ai) : this.cwd
    const rel = path.relative(root, target)
    const outside = rel.startsWith('..') || path.isAbsolute(rel)
    if (outside || SENSITIVE.test(target)) {
      const decision = await this.approve('tool', `Read ${target}`, outside ? 'The file is outside the working folder.' : 'The file may hold secrets.')
      if (decision === 'skip') {
        this.step('skipped', `Read ${target}`)
        return { content: 'The person chose not to share this file.', isError: true }
      }
    }
    try {
      const stat = fs.statSync(target)
      if (!stat.isFile()) return { content: 'That is not a file.', isError: true }
      const text = fs.readFileSync(target, 'utf8').slice(0, 100 * 1024)
      this.step('tool', `Read ${path.relative(this.cwd, target) || target}`)
      return { content: wrapData(`file ${target}`, maskSecrets(text).text) }
    } catch (error) {
      return { content: `Could not read the file: ${error.message}`, isError: true }
    }
  }

  async callMcp(tool, input) {
    const ai = this.settings.get().ai
    const detail = `${tool.mcp.server}: ${tool.mcp.tool} ${JSON.stringify(input).slice(0, 400)}`
    if (!ai.allowedTools.includes(tool.name)) {
      const decision = await this.approve('tool', detail, 'An MCP tool asks before each use unless you always allow it.')
      if (decision === 'skip') {
        this.step('skipped', detail)
        return { content: 'The person chose not to use this tool.', isError: true }
      }
      if (decision === 'always') this.settings.update({ ai: { allowedTools: [...ai.allowedTools, tool.name] } })
    }
    this.step('tool', detail)
    try {
      const result = await this.mcp.call(tool.mcp.server, tool.mcp.tool, input)
      return { content: wrapData(`MCP ${tool.mcp.server} ${tool.mcp.tool}`, maskSecrets(result.text).text), isError: result.isError }
    } catch (error) {
      return { content: `The tool failed: ${error.message}`, isError: true }
    }
  }

  stop(by = null) {
    if (this.stopped || this.failed) return
    this.stoppedBy = by ?? 'you'
    this.controller.abort()
    const asked = [...this.pending]
    this.pending.clear()
    for (const [approvalId, { resolve }] of asked) {
      this.emit({ type: 'agent-decided', approvalId })
      resolve('skip')
    }
    this.finish(by ? `Stopped by you, from ${by}.` : 'Stopped by you.')
  }
}

// Past agents from the log, newest first, each with its steps and decisions in order, for replaying (RFC 0008).
function readAgentLog(file = paths.agentLog(), limit = 30) {
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const runs = new Map()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue // a line cut short by a crash
    }
    if (!entry.agentId) continue
    let run = runs.get(entry.agentId)
    if (!run) {
      run = { id: entry.agentId, goal: '', cwd: null, startedAt: entry.at, endedAt: null, status: 'unfinished', mode: null, sandbox: false, steps: [] }
      runs.set(entry.agentId, run)
    }
    if (entry.type === 'start') Object.assign(run, { goal: entry.goal, cwd: entry.cwd, startedAt: entry.at, mode: entry.mode, sandbox: Boolean(entry.sandbox) })
    else if (entry.type === 'step') run.steps.push({ at: entry.at, kind: entry.kind, text: entry.text, exitCode: entry.exitCode })
    else if (entry.type === 'approval-asked') run.steps.push({ at: entry.at, kind: 'asked', text: entry.detail, reason: entry.reason })
    else if (entry.type === 'approval') run.steps.push({ at: entry.at, kind: 'decision', text: entry.detail, decision: entry.decision })
    else if (entry.type === 'done') Object.assign(run, { status: 'done', endedAt: entry.at, summary: entry.summary })
    else if (entry.type === 'error') Object.assign(run, { status: 'error', endedAt: entry.at, summary: entry.message })
  }
  return [...runs.values()].filter((r) => r.goal).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit)
}

module.exports = { Agent, BUILT_IN_TOOLS, readAgentLog }
