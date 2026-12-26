// Runs inside a real VS Code's extension host (started by tests/vscode.e2e.cjs), with Eloterm for VS Code loaded from
// apps/vscode (RFC 0012): it activates, its commands are registered, a command run in a real terminal with VS Code's
// shell integration is recorded in Eloterm's history with its folder and exit code, VS Code's AI sees and calls the
// tools, and the Accounts entry answers. Results go to E2E_RESULT for the runner to print.
const vscode = require('vscode')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

function waitEvent(event, predicate, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sub.dispose()
      reject(new Error(`timed out waiting for ${label}`))
    }, ms)
    const sub = event((e) => {
      if (!predicate(e)) return
      clearTimeout(timer)
      sub.dispose()
      resolve(e)
    })
  })
}

async function run() {
  const steps = []
  const step = (name, detail = '') => steps.push({ name, ok: true, detail: String(detail) })
  try {
    const ext = vscode.extensions.getExtension('agneliox.eloterm')
    assert.ok(ext, 'the extension is loaded')
    const api = await ext.activate()
    step('activates', `VS Code ${vscode.version}, Node ${process.versions.node}`)
    assert.ok(api.recorder, 'history needs node:sqlite in VS Code\'s Node.js')
    step('history database opens')

    const commands = (await vscode.commands.getCommands(true)).filter((c) => c.startsWith('eloterm.'))
    const manifest = JSON.parse(fs.readFileSync(path.join(ext.extensionPath, 'package.json'), 'utf8'))
    for (const c of manifest.contributes.commands.map((x) => x.command)) assert.ok(commands.includes(c), `${c} is registered`)
    step('commands registered', commands.sort().join(' '))

    await vscode.workspace.getConfiguration('eloterm').update('history.enabled', true, vscode.ConfigurationTarget.Global)
    // a scratch home, so the person's own ~/.bashrc is not read; VS Code still loads its shell integration
    const terminal = vscode.window.createTerminal({ name: 'e2e', shellPath: '/bin/bash', env: { HOME: process.env.E2E_HOME } })
    terminal.show()
    const integration = terminal.shellIntegration
      ?? (await waitEvent(vscode.window.onDidChangeTerminalShellIntegration, (e) => e.terminal === terminal, 30000, 'shell integration')).shellIntegration
    step('shell integration in a real terminal')
    const ended = waitEvent(vscode.window.onDidEndTerminalShellExecution, (e) => e.terminal === terminal, 30000, 'the command to end')
    integration.executeCommand('echo vscode-e2e-42 && false')
    await ended
    let found = []
    for (let i = 0; i < 40 && !found.length; i++) {
      found = api.recorder.recent({ text: 'vscode-e2e-42' })
      await new Promise((r) => setTimeout(r, 150))
    }
    assert.equal(found.length, 1, 'recorded in Eloterm history')
    assert.equal(found[0].exitCode, 1)
    assert.equal(found[0].cwd, vscode.workspace.workspaceFolders[0].uri.fsPath, 'with the folder it ran in')
    step('recorded in Eloterm history', JSON.stringify({ command: found[0].command, exitCode: found[0].exitCode, cwd: found[0].cwd }))

    const tools = vscode.lm.tools.map((t) => t.name).filter((n) => n.startsWith('eloterm')).sort()
    assert.deepEqual(tools, ['eloterm_history', 'eloterm_skills'])
    const result = await vscode.lm.invokeTool('eloterm_history', { input: { text: 'vscode-e2e' }, toolInvocationToken: undefined })
    assert.match(result.content.map((p) => p.value).join(''), /vscode-e2e-42/)
    step('tools seen and called by VS Code\'s AI', tools.join(' '))

    assert.equal(await vscode.authentication.getSession('eloterm', [], { silent: true }), undefined)
    step('Accounts entry answers (not signed in)')
    terminal.dispose()
  } catch (error) {
    steps.push({ name: 'failed', ok: false, detail: error.stack || String(error) })
  }
  fs.writeFileSync(process.env.E2E_RESULT, JSON.stringify(steps))
  if (steps.some((s) => !s.ok)) throw new Error('Eloterm for VS Code failed in VS Code')
}

module.exports = { run }
