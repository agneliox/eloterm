// Eloterm for VS Code (RFC 0012): Eloterm's history, sign-in, live sessions and AI in VS Code's terminal, built on the
// desktop app's own code (electron/lib, electron/ai, electron/features), bundled into one file (npm run vscode:build).
// It works without an account: history and @eloterm stay on this computer; only sync and live sessions need sign-in.
const vscode = require('vscode')
const { HistoryRecorder, openStore } = require('./history.cjs')
const { ElotermAuth, PROVIDER } = require('./account.cjs')
const { sessionPty, localSource, remoteSource } = require('./sessions.cjs')
const { registerChat, registerHistoryTool, registerSkillsTool, elotermConversation } = require('./chat.cjs')
const { registerMcp } = require('./mcp.cjs')
const { createSync } = require('./sync.cjs')

function activate(context) {
  const config = () => vscode.workspace.getConfiguration('eloterm')
  const storageDir = context.globalStorageUri.fsPath

  // ---- history (RFC 0006) ----
  let recorder = null
  let sync = null
  try {
    recorder = new HistoryRecorder({
      vscode,
      store: openStore(),
      getConfig: (key) => config().get(`history.${key}`),
      setConfig: (key, value) => config().update(`history.${key}`, value, vscode.ConfigurationTarget.Global),
    })
    context.subscriptions.push(
      vscode.window.onDidStartTerminalShellExecution((event) => recorder.started(event)),
      vscode.window.onDidEndTerminalShellExecution((event) => recorder.ended(event).then((entry) => entry && sync?.soon()).catch(() => {})),
      { dispose: () => recorder.store.close() },
    )
  } catch (error) {
    // an editor whose Node.js has no SQLite: everything else still works
    vscode.window.showWarningMessage(`Eloterm history is not available in this editor: ${error.message}`)
  }
  context.subscriptions.push(vscode.commands.registerCommand('eloterm.searchHistory', () => {
    if (!recorder) return vscode.window.showWarningMessage('Eloterm history is not available in this editor.')
    return recorder.searchCommand()
  }))

  // ---- sign-in (RFC 0005) ----
  const auth = new ElotermAuth({ vscode, secrets: context.secrets, storageDir, getServer: () => config().get('server') })
  context.subscriptions.push(
    vscode.authentication.registerAuthenticationProvider(PROVIDER, 'Eloterm', auth, { supportsMultipleAccounts: false }),
    vscode.commands.registerCommand('eloterm.signIn', () => vscode.authentication.getSession(PROVIDER, [], { createIfNone: true })),
    vscode.commands.registerCommand('eloterm.signOut', async () => {
      await auth.removeSession()
      vscode.window.showInformationMessage('Signed out of Eloterm on this editor.')
    }),
  )

  // ---- sync (RFC 0009 part A): history, end to end encrypted ----
  sync = createSync({
    vscode,
    auth,
    getHistory: () => recorder?.store ?? null,
    storageDir,
    secrets: context.secrets,
    getConfig: (key) => config().get(`sync.${key}`),
    setConfig: (key, value) => config().update(`sync.${key}`, value, vscode.ConfigurationTarget.Global),
  })
  context.subscriptions.push(
    sync,
    auth.onDidChangeSessions(async () => {
      if (!(await auth.client.status()).signedIn) sync.signedOut()
      else sync.soon()
    }),
    vscode.commands.registerCommand('eloterm.sync.turnOn', () => sync.turnOn()),
    vscode.commands.registerCommand('eloterm.sync.turnOff', () => sync.turnOff()),
    vscode.commands.registerCommand('eloterm.sync.now', () => sync.now()),
    vscode.commands.registerCommand('eloterm.sync.enterKey', () => sync.enterKey()),
  )
  sync.soon()

  // ---- live sessions (RFC 0009 part B) ----
  context.subscriptions.push(vscode.commands.registerCommand('eloterm.attach', () => attach({ auth, storageDir })))

  // ---- AI (RFC 0008) ----
  // the desktop app's keys stay in the system keychain; they are read there for each request, never copied (RFC 0010)
  const keychain = require('../../../electron/lib/keychain.cjs')
  if (vscode.chat?.createChatParticipant) {
    registerChat({
      vscode,
      context,
      recorder,
      getModels: () => config().get('chat.models') || 'vscode',
      openEloterm: ({ task, system }) => elotermConversation({ keychain, auth, task, system }),
    })
  }
  if (recorder && vscode.lm?.registerTool) registerHistoryTool({ vscode, context, recorder })
  if (vscode.lm?.registerTool) registerSkillsTool({ vscode, context })
  if (vscode.lm) registerMcp({ vscode, context })

  return { recorder, auth, sync }
}

// Picks a session on this computer or on another machine and opens it as a terminal tab.
async function attach({ auth, storageDir }) {
  const items = []
  let local = null
  try {
    local = await localSource()
    for (const s of await local.request({ t: 'list' })) {
      if (!s.exited) items.push({ label: s.name, description: `${s.shell} · ${s.cwd}`, detail: 'This computer', source: 'local', session: s })
    }
  } catch {
    local = null
  }
  const status = await auth.client.status()
  if (status.signedIn) {
    const hosts = await auth.client.request('GET', '/hosts').catch(() => [])
    for (const machine of Array.isArray(hosts) ? hosts : []) if (machine.id !== status.deviceId) items.push({ label: `$(remote) ${machine.name}`, description: 'Another of your machines, through the relay', source: 'remote', machine })
  }
  if (!items.length) {
    local?.close()
    const answer = await vscode.window.showInformationMessage(
      status.signedIn ? 'No Eloterm sessions are running. Start one in the Eloterm app, or run eloterm new in a terminal.' : 'No Eloterm sessions are running on this computer. Sign in to open your other machines\' sessions.',
      ...(status.signedIn ? [] : ['Sign in']),
    )
    if (answer === 'Sign in') await vscode.authentication.getSession(PROVIDER, [], { createIfNone: true })
    return null
  }
  const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Open an Eloterm session in a terminal tab' })
  if (!chosen) {
    local?.close()
    return null
  }
  if (chosen.source === 'local') return openTerminal(chosen.session.name, local, chosen.session.id)
  local?.close()

  const token = await auth.token()
  const remote = await remoteSource({
    server: auth.client.server(),
    token,
    machine: chosen.machine,
    storageDir,
    name: `VS Code on ${require('node:os').hostname()}`,
    onState: (state) => {
      if (state.phase === 'waiting') vscode.window.showInformationMessage(`Allow this editor on ${chosen.machine.name}. Check that it shows ${state.myFingerprint}; ${chosen.machine.name}'s own fingerprint is ${state.theirFingerprint}.`)
    },
  })
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Opening ${chosen.machine.name}…` }, () => remote.open())
  } catch (error) {
    remote.close()
    vscode.window.showErrorMessage(error.message)
    return null
  }
  const sessions = (await remote.request({ t: 'list' })).filter((s) => !s.exited)
  const session = sessions.length === 1 ? sessions[0] : (await vscode.window.showQuickPick(sessions.map((s) => ({ label: s.name, description: `${s.shell} · ${s.cwd}`, session: s })), { placeHolder: `Sessions on ${chosen.machine.name}` }))?.session
  if (!session) {
    remote.close()
    return null
  }
  return openTerminal(`${session.name} (${chosen.machine.name})`, remote, session.id)
}

function openTerminal(name, source, sessionId) {
  const pty = sessionPty({ vscode, source, sessionId })
  const close = pty.close
  pty.close = () => {
    close()
    source.close()
  }
  const terminal = vscode.window.createTerminal({ name: `Eloterm: ${name}`, pty })
  terminal.show()
  return terminal
}

function deactivate() {}

module.exports = { activate, deactivate }
