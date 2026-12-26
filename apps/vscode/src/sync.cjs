// Sync from VS Code (RFC 0012, RFC 0009 part A): the desktop app's own sync engine, run by the extension, so command
// history follows the person to their other devices even without the Eloterm app on this computer. It carries history
// only: VS Code's settings stay with VS Code's own Settings Sync, and @eloterm conversations are VS Code's. Everything
// is end-to-end encrypted with the account's sync key, kept in VS Code's secret storage; secrets never sync (RFC 0010).
const path = require('node:path')
const { SyncEngine } = require('../../../electron/features/sync.cjs')

const KINDS = { history: true, settings: false, ai: false, workspaces: false, skills: false }
const ROUND_MS = 2 * 60 * 1000

function createSync({ vscode, auth, getHistory, storageDir, secrets, getConfig, setConfig }) {
  let enabled = null // set here before the setting is written, so a round right after turning on sees it
  const settings = {
    get: () => ({ sync: { enabled: enabled ?? getConfig('enabled') === true, kinds: KINDS } }),
    update: (patch) => {
      if (patch?.sync && 'enabled' in patch.sync) {
        enabled = Boolean(patch.sync.enabled)
        Promise.resolve(setConfig('enabled', enabled)).catch(() => {})
      }
    },
  }
  const engine = new SyncEngine({
    settings,
    keychain: {
      getSecret: async (name) => (await secrets.get(name)) ?? null,
      setSecret: (name, value) => secrets.store(name, value),
      deleteSecret: (name) => secrets.delete(name),
    },
    account: auth.client,
    getHistory,
    dataDir: storageDir,
    skillsDir: path.join(storageDir, 'skills'),
  })

  let timer = null
  const soon = (delay = 5000) => {
    if (!settings.get().sync.enabled) return
    clearTimeout(timer)
    timer = setTimeout(() => engine.now().catch(() => {}), delay)
  }
  const interval = setInterval(() => soon(0), ROUND_MS)
  interval.unref?.()

  const report = async (status) => {
    if (status.error) vscode.window.showWarningMessage(`Eloterm sync: ${status.error}`)
    else vscode.window.showInformationMessage(status.enabled ? `Eloterm history is synced${status.pending ? ` (${status.pending} waiting)` : ''}.` : 'Eloterm sync is off on this editor.')
    return status
  }

  // Eloterm: Turn on sync. A new account gets a sync key, shown once as the recovery key; an account that already syncs
  // from another device needs that key, from the recovery key or a pairing code (RFC 0009).
  async function turnOn() {
    if (!(await auth.client.status()).signedIn) await vscode.authentication.getSession('eloterm', [], { createIfNone: true })
    const { recoveryKey, status } = await engine.enable()
    if (recoveryKey) {
      const answer = await vscode.window.showInformationMessage(
        'Eloterm sync is on. Keep this recovery key somewhere safe: it is the only way to read your synced history on a new device if you lose this one.',
        { modal: true, detail: recoveryKey },
        'Copy the recovery key',
      )
      if (answer) await vscode.env.clipboard.writeText(recoveryKey)
      return status
    }
    if (!status.hasKey) return enterKey()
    return report(status)
  }

  // Eloterm: Enter recovery key or pairing code.
  async function enterKey() {
    const text = await vscode.window.showInputBox({
      title: 'Eloterm sync',
      prompt: 'This account already syncs from another device. Enter its recovery key (ELOTERM-…) or a pairing code from Account → Sync → Pair a device.',
      ignoreFocusOut: true,
      password: true,
    })
    if (!text) return null
    const status = /^\s*ELOTERM-/i.test(text) ? await engine.useRecoveryKey(text.trim()) : await engine.usePairingCode(text.trim())
    return report(status)
  }

  async function turnOff() {
    return report(await engine.disable())
  }

  async function now() {
    return report(await engine.now())
  }

  return {
    engine,
    soon,
    turnOn,
    enterKey,
    turnOff,
    now,
    signedOut: () => settings.update({ sync: { enabled: false } }),
    dispose: () => {
      clearTimeout(timer)
      clearInterval(interval)
    },
  }
}

module.exports = { createSync, KINDS }
