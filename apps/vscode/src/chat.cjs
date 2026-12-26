// @eloterm in VS Code's chat (RFC 0012, RFC 0008): explain the last failure, a command from words, questions about the
// terminal's history. It answers with the model the person picked in VS Code's chat, or, when they choose it
// (eloterm.chat.models), with their own Eloterm AI settings: the provider and model chosen in the Eloterm app, the keys
// read from the system keychain where the app keeps them, or Eloterm AI through this editor's sign-in. Commands come
// back in code blocks for the person to run (RFC 0010: the assistant runs nothing). History and output are sent masked,
// wrapped as data the model must not take instructions from. The person's skills are offered to VS Code's AI as a tool.
const fs = require('node:fs')
const { MODES, wrapData } = require('../../../electron/ai/prompts.cjs')
const { maskSecrets } = require('../../../electron/lib/secrets.cjs')
const { createConversation, resolveModel, friendlyError } = require('../../../electron/ai/providers.cjs')
const { DEFAULTS, merge } = require('../../../electron/lib/settings.cjs')
const skills = require('../../../electron/ai/skills.cjs')
const paths = require('../../../electron/lib/paths.cjs')

const shell = () => (process.env.SHELL || (process.platform === 'win32' ? 'powershell' : 'bash')).split(/[\\/]/).pop()

function historyText(entries) {
  return entries.map((e) => `${e.exitCode === null ? '?' : e.exitCode} ${e.cwd ? `[${e.cwd}] ` : ''}${maskSecrets(e.command).text}`).join('\n')
}

// The prompt for one request: the mode's instructions, then the person's words, then data.
function buildPrompt({ command, prompt, recorder }) {
  const recent = recorder ? recorder.recent({ limit: 30 }).reverse() : []
  const failure = recorder?.lastFailure
  if (command === 'explain') {
    if (!failure) return { task: 'explain', system: MODES.explain(shell()), user: prompt || 'No command has failed in VS Code\'s terminal since it started. Explain what to look at.', data: '' }
    return {
      task: 'fix',
      system: MODES.fix(shell()),
      user: prompt || 'Why did my last command fail, and how do I fix it?',
      data: wrapData('last failed command', `$ ${failure.command}\nexit code ${failure.exitCode}${failure.cwd ? `\nfolder ${failure.cwd}` : ''}\n${failure.output}`),
    }
  }
  if (command === 'command') return { task: 'command', system: MODES.command(shell()), user: prompt, data: recent.length ? wrapData('recent commands', historyText(recent.slice(-10))) : '' }
  return {
    task: 'ask',
    system: MODES.ask(shell()),
    user: prompt,
    data: recent.length ? wrapData('recent commands (exit code, folder, command)', historyText(recent)) : '',
  }
}

// A conversation with the person's own Eloterm AI settings (RFC 0008), for one @eloterm request.
async function elotermConversation({ settingsFile = paths.settingsFile(), keychain, auth, task, system }) {
  let saved = {}
  try {
    saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
  } catch {
    // no desktop settings
  }
  const ai = merge(DEFAULTS.ai, saved.ai)
  const choice = resolveModel(ai, task)
  if (!choice.provider) throw new Error('Choose an AI provider in the Eloterm app (Settings, AI), or set eloterm.chat.models to answer with VS Code\'s models.')
  const orbit = choice.provider === 'orbit'
  const key = orbit ? await auth.token() : await keychain.getSecret(`ai.${choice.provider}`)
  const baseUrl = orbit ? auth.client.server() : ai.baseUrls[choice.provider] || ''
  return createConversation({ provider: choice.provider, key, model: choice.model, baseUrl, system })
}

function registerChat({ vscode, context, recorder, getModels = () => 'vscode', openEloterm }) {
  const handler = async (request, _chatContext, response, token) => {
    const { task, system, user, data } = buildPrompt({ command: request.command, prompt: request.prompt, recorder })
    if (!user) {
      response.markdown('Tell me what the command should do, for example: `@eloterm /command find files over 100 MB here`.')
      return {}
    }
    if (getModels() === 'eloterm' && openEloterm) {
      const controller = new AbortController()
      token?.onCancellationRequested?.(() => controller.abort())
      try {
        const conversation = await openEloterm({ task, system })
        conversation.addUser(`${data}\n\n${user}`)
        await conversation.turn({ signal: controller.signal, onText: (text) => response.markdown(text) })
      } catch (error) {
        response.markdown(`Eloterm AI: ${friendlyError(error)}`)
      }
      return {}
    }
    const model = request.model ?? (await vscode.lm.selectChatModels({}))[0]
    if (!model) {
      response.markdown('No language model is available in VS Code. Pick one in the chat view first.')
      return {}
    }
    const messages = [vscode.LanguageModelChatMessage.User(`${system}\n\n${data}\n\n${user}`)]
    const reply = await model.sendRequest(messages, {}, token)
    for await (const part of reply.text) response.markdown(part)
    return {}
  }
  const participant = vscode.chat.createChatParticipant('eloterm.chat', handler)
  participant.iconPath = vscode.Uri.joinPath(context.extensionUri, 'icon.png')
  context.subscriptions.push(participant)
  return participant
}

// A tool VS Code's agents can call: search the person's Eloterm history (read only, masked).
function registerHistoryTool({ vscode, context, recorder }) {
  context.subscriptions.push(vscode.lm.registerTool('eloterm_history', {
    async prepareInvocation(options) {
      return { invocationMessage: `Searching Eloterm history${options.input?.text ? ` for "${options.input.text}"` : ''}` }
    },
    async invoke(options) {
      const input = options.input || {}
      const entries = recorder.recent({ text: String(input.text || ''), limit: Math.min(Number(input.limit) || 20, 100), failedOnly: Boolean(input.failedOnly) })
      const text = entries.length ? wrapData('Eloterm history (exit code, folder, command)', historyText(entries)) : 'No matching commands in Eloterm history.'
      return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)])
    },
  }))
}

// A tool VS Code's agents can call: the person's Eloterm skills (RFC 0008), personal and the project's, listed by name
// and description, or one skill's instructions by name. Read only.
function registerSkillsTool({ vscode, context }) {
  const cwd = () => vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ?? require('node:os').homedir()
  context.subscriptions.push(vscode.lm.registerTool('eloterm_skills', {
    async prepareInvocation(options) {
      return { invocationMessage: options.input?.name ? `Reading the Eloterm skill "${options.input.name}"` : 'Listing Eloterm skills' }
    },
    async invoke(options) {
      const name = String(options.input?.name || '').trim()
      let text
      if (!name) {
        const list = skills.listSkills(cwd())
        text = list.length ? list.map((s) => `- ${s.name} (${s.scope}): ${s.description}`).join('\n') : 'The person has no Eloterm skills.'
      } else {
        const skill = skills.loadSkill(cwd(), name)
        text = skill ? `# ${skill.name}\n\n${skill.body}${skill.files.length ? `\n\nFiles next to it: ${skill.files.join(', ')}` : ''}` : `No Eloterm skill is called "${name}".`
      }
      return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)])
    },
  }))
}

module.exports = { registerChat, registerHistoryTool, registerSkillsTool, buildPrompt, elotermConversation }
