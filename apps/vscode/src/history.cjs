// Command history in VS Code's terminal (RFC 0012, RFC 0006): commands that end in a terminal with VS Code's shell
// integration are recorded in Eloterm's history database on this computer, the one the desktop app uses, with their
// folder, exit code and duration; secrets are masked or the command dropped (RFC 0010). Recording is asked once.
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')
const paths = require('../../../electron/lib/paths.cjs')
const { maskSecrets } = require('../../../electron/lib/secrets.cjs')

const MEDIUM_CONFIDENCE = 1 // TerminalShellExecutionCommandLineConfidence.Medium
const OUTPUT_KEEP = 4000

function openStore(file = paths.historyDb()) {
  // node:sqlite is in the Node.js that VS Code ships since 2025; older editors get a clear message instead of history
  const { HistoryStore } = require('../../../electron/lib/history.cjs')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  return new HistoryStore(file)
}

class HistoryRecorder {
  constructor({ vscode, store, getConfig, setConfig, device = os.hostname() }) {
    this.vscode = vscode
    this.store = store
    this.getConfig = getConfig // (key) => value under eloterm.history
    this.setConfig = setConfig // (key, value) => Promise
    this.device = device
    this.asking = null
    this.outputs = new WeakMap() // execution -> output read so far (kept in memory only)
    this.lastFailure = null // { command, cwd, exitCode, output }
  }

  // Asks once whether to record; until the person answers, nothing is recorded (RFC 0006).
  async allowed() {
    const enabled = this.getConfig('enabled')
    if (enabled === true || enabled === false) return enabled
    if (!this.asking) {
      this.asking = Promise.resolve(this.vscode.window
        .showInformationMessage('Record the commands you run in VS Code\'s terminal in Eloterm\'s history on this computer? Secrets are masked; nothing leaves the computer unless you turn on sync.', 'Record', 'Not now'))
        .then(async (answer) => {
          if (answer) await this.setConfig('enabled', answer === 'Record')
          return answer === 'Record'
        })
        .finally(() => {
          this.asking = null
        })
    }
    return this.asking
  }

  // The output of a running command, read as it comes, for /explain in @eloterm (never saved).
  started(event) {
    const execution = event.execution
    if (!execution?.read) return
    let text = ''
    this.outputs.set(execution, () => text)
    ;(async () => {
      try {
        for await (const chunk of execution.read()) text = (text + chunk).slice(-OUTPUT_KEEP * 2)
      } catch {
        // the terminal closed
      }
    })()
  }

  async ended(event) {
    const execution = event.execution
    const commandLine = execution?.commandLine
    if (!commandLine?.value || (commandLine.confidence ?? 2) < MEDIUM_CONFIDENCE) return null
    const command = commandLine.value.replace(/\r?\n$/, '')
    const exitCode = typeof event.exitCode === 'number' ? event.exitCode : null
    // the command's own folder when VS Code has it, else the terminal's current folder from shell integration
    const cwd = execution.cwd?.fsPath ?? event.terminal?.shellIntegration?.cwd?.fsPath ?? null
    const output = this.outputs.get(execution)?.() ?? ''
    if (exitCode !== null && exitCode !== 0) this.lastFailure = { command: maskSecrets(command).text, cwd, exitCode, output: maskSecrets(output.slice(-OUTPUT_KEEP)).text }
    // a leading space keeps a command out of history, as in the shells (RFC 0006)
    if (command.startsWith(' ') || !command.trim()) return null
    if (!(await this.allowed())) return null
    const masked = maskSecrets(command)
    if (masked.found && this.getConfig('secretAction') === 'drop') return null
    const startedAt = execution.startedAt ?? Date.now()
    return this.store.add({
      command: masked.text,
      cwd,
      startedAt,
      durationMs: execution.startedAt ? Date.now() - execution.startedAt : null,
      exitCode,
      tabTitle: event.terminal?.name ?? null,
      device: this.device,
      host: os.hostname(),
    })
  }

  recent({ text = '', limit = 50, failedOnly = false } = {}) {
    return this.store.search({ text, limit, failedOnly })
  }

  // Eloterm: Search history. The chosen command goes on the line of the active terminal, not run (RFC 0006).
  async searchCommand() {
    const vscode = this.vscode
    const pick = vscode.window.createQuickPick()
    pick.placeholder = 'Search Eloterm history (Enter puts the command on the line)'
    pick.matchOnDescription = true
    const fill = (text) => {
      pick.items = this.recent({ text, limit: 200 }).map((e) => ({
        label: e.command,
        description: [e.cwd, e.exitCode ? `exit ${e.exitCode}` : null].filter(Boolean).join(' · '),
        detail: new Date(e.startedAt).toLocaleString(),
        command: e.command,
      }))
    }
    fill('')
    pick.onDidChangeValue((value) => fill(value))
    return new Promise((resolve) => {
      pick.onDidAccept(() => {
        const chosen = pick.selectedItems[0]
        // the choice is settled before hiding: hiding resolves with nothing chosen
        if (chosen) {
          const terminal = vscode.window.activeTerminal ?? vscode.window.createTerminal('Eloterm')
          terminal.show()
          terminal.sendText(chosen.command, false)
        }
        resolve(chosen?.command ?? null)
        pick.hide()
      })
      pick.onDidHide(() => {
        pick.dispose()
        resolve(null)
      })
      pick.show()
    })
  }
}

module.exports = { HistoryRecorder, openStore }
