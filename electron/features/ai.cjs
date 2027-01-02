// The AI feature (RFC 0008): the assistant (command from words, explain, fix the last failure, ask about the session,
// next-command chips, commit messages), agents, MCP servers, skills and saved conversations. Context the assistant sees
// is chosen per tab, masked for secrets and can be previewed before it is sent (RFC 0010).
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const paths = require('../lib/paths.cjs')
const { maskSecrets } = require('../lib/secrets.cjs')
const { stripAnsi } = require('../lib/osc.cjs')
const { createConversation, detectOllama, testProvider, friendlyError, PROVIDERS, resolveModel } = require('../ai/providers.cjs')
const { MODES, wrapData, agentSystem, extractCommands } = require('../ai/prompts.cjs')
const { McpManager } = require('../ai/mcp.cjs')
const skills = require('../ai/skills.cjs')
const { Agent, readAgentLog } = require('../ai/agent.cjs')
const git = require('./git.cjs')
const { Worktrees } = require('./worktrees.cjs')

const MAX_CONVERSATIONS = 50
const conversationsFile = () => path.join(paths.ensure(paths.dataDir()), 'ai-conversations.json')

function loadConversations() {
  try {
    return JSON.parse(fs.readFileSync(conversationsFile(), 'utf8'))
  } catch {
    return []
  }
}

function saveConversations(list) {
  fs.writeFileSync(conversationsFile(), JSON.stringify(list.slice(0, MAX_CONVERSATIONS)), { mode: 0o600 })
}

// Builds what is sent for one request: the system prompt and the user message with its context.
async function buildRequest(input, { settings, host, getHistory }) {
  const ai = settings.get().ai
  const mode = MODES[input.mode] ? input.mode : 'ask'
  if (input.noAi) throw new Error('AI is turned off for this tab.')
  const parts = []
  let masked = 0
  const add = (label, text) => {
    if (!text) return
    const m = maskSecrets(String(text))
    masked += m.found
    parts.push(wrapData(label, m.text))
  }

  let session = null
  if (input.sessionId) {
    const sessions = await host.request({ t: 'list' }).catch(() => [])
    session = sessions.find((s) => s.id === input.sessionId) || null
  }
  const cwd = input.cwd || session?.cwd || null
  let level = input.context || ai.context
  // a private tab shares at most its folder unless the person selects text or asks about its failure (RFC 0010)
  if (session?.private && level !== 'none') level = 'line'

  if (mode === 'commit') {
    if (!cwd) throw new Error('No folder to read the staged changes from.')
    const state = await git.status(cwd)
    if (!state.repo) throw new Error('This folder is not in a git repository.')
    const staged = await new Promise((resolve) => {
      require('node:child_process').execFile('git', ['-C', cwd, 'diff', '--cached', '--no-color', '--stat', '--patch'], { maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => resolve(error ? '' : stdout))
    })
    if (!staged.trim()) throw new Error('Nothing is staged. Stage the changes to describe first.')
    add('staged diff', staged.length > 60000 ? `${staged.slice(0, 60000)}\n[diff cut at 60000 characters]` : staged)
    return { system: MODES.commit(), user: `${parts.join('\n\n')}\n\nWrite the commit message.`, masked, mode }
  }

  if (level !== 'none') {
    const facts = [`Folder: ${cwd || 'unknown'}`, `Shell: ${session?.shell || 'bash'}`]
    add('terminal', facts.join('\n'))
  }
  if ((level === 'commands' || level === 'output' || mode === 'suggest') && input.sessionId && !session?.private) {
    const history = getHistory()
    const recent = history ? history.search({ sessionId: input.sessionId, limit: 15 }) : []
    if (recent.length) {
      add('recent commands, newest last', recent.reverse().map((e) => `[exit ${e.exitCode ?? '?'}] ${e.command}`).join('\n'))
    }
  }
  if (level === 'output' && input.sessionId && !session?.private) {
    add('recent terminal output', await host.request({ t: 'tail', id: input.sessionId, chars: 6000 }).catch(() => ''))
  }
  if (ai.includeGit && cwd && level !== 'none') {
    const state = await git.status(cwd).catch(() => null)
    if (state?.repo) {
      const files = (state.files || []).slice(0, 30).map((f) => `${f.untracked ? '??' : `${f.index}${f.worktree}`} ${f.path}`)
      add('git', `Branch: ${state.branch || '(detached)'}${state.upstream ? ` tracking ${state.upstream}` : ''}, ahead ${state.ahead}, behind ${state.behind}\n${files.join('\n')}`)
    }
  }
  if (mode === 'fix') {
    const last = input.failure || (input.sessionId ? await host.request({ t: 'last-command', id: input.sessionId }).catch(() => null) : null)
    if (!last) throw new Error('There is no failed command to look at in this terminal.')
    add('failed command', `Command: ${last.command}\nExit code: ${last.exitCode}\nFolder: ${last.cwd || cwd || 'unknown'}`)
    if (last.outputTail) add('its output (end)', stripAnsi(last.outputTail).slice(-5000))
  }
  if (input.selection) add('selected text', String(input.selection).slice(0, 20000))

  const ask = {
    command: `Request: ${input.text || ''}`,
    suggest: 'What might I run next?',
    explain: input.text ? `Explain: ${input.text}` : 'Explain the selected text.',
    fix: 'Why did this fail, and how do I fix it?',
    ask: input.text || '',
  }[mode]
  const questionMasked = maskSecrets(ask)
  masked += questionMasked.found
  return { system: MODES[mode](session?.shell), user: `${parts.join('\n\n')}${parts.length ? '\n\n' : ''}${questionMasked.text}`, masked, mode }
}


// Eloterm AI uses the account's server and this device's token instead of a key of its own (RFC 0008).
function elotermServer(settings) {
  return (process.env.ELOTERM_SERVER_URL || settings.get().account.server).replace(/\/$/, '')
}
const keyFor = (keychain, id) => keychain.getSecret(id === 'orbit' ? 'account.token' : `ai.${id}`)

function register({ ipcMain, settings, host, keychain, send, getHistory, features }) {
  const requests = new Map() // requestId -> AbortController
  const agents = new Map()
  const worktrees = new Worktrees()
  // MCP servers and tools from VS Code extensions join the person's own (RFC 0011); each use still asks first
  let extensionServers = []
  const refreshExtensionServers = () => {
    const manager = features?.extensions
    if (!manager) return
    manager.mcpServers().then((list) => {
      extensionServers = list.map((s) => ({ name: `ext-${s.label}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40), command: s.command, args: s.args, env: s.env, url: s.url, enabled: true, extension: s.extension }))
    }).catch(() => {})
  }
  features?.on?.('extensions-mcp', refreshExtensionServers)
  const mcp = new McpManager({
    getServers: () => [...settings.get().ai.mcpServers, ...extensionServers],
    getSecret: (name) => keychain.getSecret(name),
    getExtraTools: () => features?.extensions?.tools() ?? Promise.resolve([]),
    callExtra: (name, input) => features.extensions.invokeTool(name, input).then((r) => ({ text: r.text, isError: false })),
  })
  const emit = (event) => send('ai:event', event)
  if (features) Object.assign(features, { agents, worktrees }) // for the person's other devices (agent-control.cjs)

  async function newConversation({ system, tools, provider, task }) {
    const ai = settings.get().ai
    const choice = resolveModel(ai, task)
    const id = provider || choice.provider
    if (!id) throw new Error('Choose an AI provider in Settings, AI.')
    const key = await keyFor(keychain, id)
    const baseUrl = id === 'orbit' ? elotermServer(settings) : ai.baseUrls[id] || ''
    return createConversation({ provider: id, key, model: provider ? ai.models[id] : choice.model, baseUrl, system, tools })
  }

  ipcMain.handle('ai:providers', () => PROVIDERS)

  ipcMain.handle('ai:preview', async (_event, input) => {
    const request = await buildRequest(input || {}, { settings, host, getHistory })
    return { text: request.user, masked: request.masked, provider: resolveModel(settings.get().ai, request.mode).provider }
  })

  ipcMain.handle('ai:ask', async (_event, input = {}) => {
    const requestId = crypto.randomUUID()
    const request = await buildRequest(input, { settings, host, getHistory })
    const controller = new AbortController()
    requests.set(requestId, controller)
    const run = async () => {
      const conversation = await newConversation({ system: request.system, task: request.mode })
      let stored = null
      const list = loadConversations()
      if (request.mode === 'ask' && input.conversationId) {
        stored = list.find((c) => c.id === input.conversationId) || null
        for (const m of stored?.messages || []) {
          if (m.role === 'user') conversation.addUser(m.content)
          else conversation.addAssistantText(m.content)
        }
      }
      conversation.addUser(request.user)
      const reply = await conversation.turn({ signal: controller.signal, onText: (text) => emit({ type: 'text', requestId, text }) })
      const text = reply.stop === 'refusal' && !reply.text ? 'The model declined to answer this.' : reply.text
      let conversationId
      if (request.mode === 'ask' || request.mode === 'explain' || request.mode === 'fix') {
        // conversations keep what was asked (masked, as sent) and the answers, on this device (RFC 0008)
        stored = stored || { id: crypto.randomUUID(), title: (input.text || request.mode).slice(0, 60), messages: [] }
        stored.messages.push({ role: 'user', content: request.user }, { role: 'assistant', content: text })
        stored.updatedAt = Date.now()
        saveConversations([stored, ...list.filter((c) => c.id !== stored.id)])
        conversationId = stored.id
      }
      emit({ type: 'done', requestId, text, conversationId, commands: extractCommands(text).slice(0, request.mode === 'suggest' ? 3 : 5) })
    }
    run()
      .catch((error) => emit({ type: 'error', requestId, message: friendlyError(error) }))
      .finally(() => requests.delete(requestId))
    return { requestId }
  })

  ipcMain.handle('ai:cancel', (_event, requestId) => {
    const controller = requests.get(String(requestId))
    if (!controller) return false
    controller.abort()
    return true
  })

  ipcMain.handle('ai:test-provider', async (_event, provider) => {
    const ai = settings.get().ai
    const key = await keyFor(keychain, provider)
    return testProvider({ provider, key, baseUrl: provider === 'orbit' ? elotermServer(settings) : ai.baseUrls[provider] || '' })
  })

  // local models on this computer, offered when no provider is chosen yet (RFC 0008)
  ipcMain.handle('ai:detect-local', () => detectOllama(settings.get().ai.baseUrls.ollama))

  ipcMain.handle('ai:agent-start', async (_event, input = {}) => {
    const goal = String(input.goal || '').trim()
    if (!goal) throw new Error('Describe the task for the agent.')
    if (input.noAi) throw new Error('AI is turned off for this tab.')
    const ai = settings.get().ai
    if (!resolveModel(ai, 'agent').provider) throw new Error('Choose an AI provider in Settings, AI.')
    const cwd = input.cwd || require('node:os').homedir()
    const sessions = await host.request({ t: 'list' }).catch(() => [])
    const shell = sessions.find((s) => s.id === input.sessionId)?.shell || 'bash'
    const id = crypto.randomUUID()
    const copy = input.worktree ? await worktrees.create({ id, goal, cwd }) : null
    const agent = new Agent({
      id,
      goal,
      cwd: copy ? copy.cwd : cwd,
      worktree: copy && { ...copy, from: cwd },
      settings,
      host,
      mcp,
      skills: { load: skills.loadSkill },
      send: (event) => {
        emit(event)
        features?.emit?.('agent', agent, event)
      },
      newConversation: (options) => newConversation({ ...options, task: 'agent' }),
      system: agentSystem({ shell, cwd: copy ? copy.cwd : cwd, mode: ai.approvalMode, skills: skills.listSkills(cwd), worktree: copy }),
    })
    agents.set(agent.id, agent)
    try {
      return { ...(await agent.start()), worktree: copy && { path: copy.path, branch: copy.branch } }
    } catch (error) {
      // nothing ran, so nothing is lost with the copy
      agents.delete(agent.id)
      if (copy) await worktrees.discard(copy.id).catch(() => {})
      throw error
    }
  })

  ipcMain.handle('ai:agent-approve', (_event, agentId, approvalId, decision) => {
    const agent = agents.get(String(agentId))
    if (!agent || !['run', 'skip', 'always'].includes(decision)) return false
    return agent.decide(String(approvalId), decision)
  })

  ipcMain.handle('ai:agent-stop', (_event, agentId) => {
    const agent = agents.get(String(agentId))
    if (!agent) return false
    agent.stop()
    return true
  })

  // the agents' copies of a repository: what each changed, bringing it over, deleting it
  const running = (id) => {
    const agent = agents.get(String(id))
    return Boolean(agent && !agent.stopped && !agent.failed)
  }
  ipcMain.handle('ai:worktrees', async (_event, cwd) => (await worktrees.list(cwd ? String(cwd) : null)).map((w) => ({ ...w, running: running(w.id) })))
  ipcMain.handle('ai:worktree-diff', (_event, id, file) => worktrees.diff(id, file))
  ipcMain.handle('ai:worktree-bring', async (_event, id, sessionId, cwd) => {
    if (running(id)) throw new Error('The agent is still working. Wait for it, or stop it first.')
    const command = await worktrees.bringCommand(id, String(cwd))
    // in the person's terminal, visibly (RFC 0007)
    const { exitCode } = await host.request({ t: 'run', id: String(sessionId), command, timeoutMs: 5 * 60 * 1000 })
    if (exitCode === 0) worktrees.brought(id)
    return { exitCode, command }
  })
  ipcMain.handle('ai:worktree-discard', async (_event, id) => {
    if (running(id)) throw new Error('The agent is still working. Stop it first.')
    const session = agents.get(String(id))?.sessionId
    await worktrees.discard(id)
    if (session) await host.request({ t: 'kill', id: session }).catch(() => {}) // its shell sits in a folder that is gone
    return true
  })

  ipcMain.handle('ai:mcp-status', () => mcp.status())
  ipcMain.handle('ai:agent-history', () => readAgentLog())

  // Eloterm as an MCP server for outside agents (RFC 0008): the host keeps the switch and the approved names.
  const AGENT_ACTIONS = new Set(['status', 'configure', 'approve', 'deny', 'revoke'])
  ipcMain.handle('ai:agents', (_event, action, value) => {
    if (!AGENT_ACTIONS.has(action)) throw new Error('Unknown action.')
    return host.request({ t: `agents:${action}`, name: typeof value === 'string' ? value : undefined, enabled: typeof value === 'boolean' ? value : undefined })
  })
  ipcMain.handle('ai:mcp-server-command', () => {
    const script = path.join(__dirname, '..', 'mcp-server.cjs')
    return { command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } }
  })
  ipcMain.handle('ai:skills', (_event, cwd) => skills.listSkills(cwd ? String(cwd) : null))
  ipcMain.handle('ai:conversations', () => loadConversations())
  ipcMain.handle('ai:conversation-delete', (_event, id) => {
    saveConversations(loadConversations().filter((c) => c.id !== id))
    return true
  })

  // outside Electron (tests) require('electron') is only a path, with no app
  require('electron').app?.on('will-quit', () => {
    for (const agent of agents.values()) agent.stop()
    mcp.close()
  })
}

module.exports = { register, buildRequest, resolveModel }
