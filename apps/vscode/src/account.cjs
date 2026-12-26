// Signing VS Code in to Eloterm (RFC 0012, RFC 0005): an "Eloterm" entry in VS Code's Accounts menu, through
// authentication.registerAuthenticationProvider. Sign-in uses the device code, shown in VS Code with a button that opens
// the page; the device token is kept in VS Code's secret storage, which uses the system keychain (RFC 0010). The account
// client is the desktop app's own.
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')
const { AccountClient } = require('../../../electron/features/account.cjs')
const { DEFAULTS } = require('../../../electron/lib/settings.cjs')
const paths = require('../../../electron/lib/paths.cjs')

const PROVIDER = 'eloterm'

const SIGN_IN_WAYS = [
  { label: '$(github) GitHub', description: 'The GitHub account VS Code already has', provider: 'github' },
  { label: '$(account) Microsoft', description: 'The Microsoft account VS Code already has', provider: 'microsoft' },
  { label: '$(key) Another way', description: 'Google, GitLab, Apple, a passkey or your company, with a code in the browser', provider: null },
]

// The server: the extension's setting, else the desktop app's, else Eloterm's default (RFC 0012).
function serverFor(configured) {
  if (configured) return configured
  try {
    return JSON.parse(fs.readFileSync(paths.settingsFile(), 'utf8')).account?.server || DEFAULTS.account.server
  } catch {
    return DEFAULTS.account.server
  }
}

class ElotermAuth {
  constructor({ vscode, secrets, storageDir, getServer }) {
    this.vscode = vscode
    this.changed = new vscode.EventEmitter()
    this.onDidChangeSessions = this.changed.event
    fs.mkdirSync(storageDir, { recursive: true })
    this.client = new AccountClient({
      settings: { get: () => ({ account: { server: serverFor(getServer()) } }) },
      keychain: {
        getSecret: async (name) => (await secrets.get(name)) ?? null,
        setSecret: (name, value) => secrets.store(name, value),
        deleteSecret: (name) => secrets.delete(name),
      },
      openExternal: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
      cacheFile: path.join(storageDir, 'account.json'),
      deviceName: `VS Code on ${os.hostname()}`,
      onEvent: (event) => {
        if (event.type === 'device-code') this.showCode(event)
        if (event.type === 'signed-in' || event.type === 'signed-out') this.changed.fire({ added: [], removed: [], changed: [] })
      },
    })
  }

  showCode({ userCode, verificationUri }) {
    const vscode = this.vscode
    vscode.window.showInformationMessage(`To sign in to Eloterm (${this.client.server()}), open ${verificationUri} and enter ${userCode}.`, 'Open the page', 'Copy the code').then((answer) => {
      if (answer === 'Open the page') vscode.env.openExternal(vscode.Uri.parse(`${verificationUri}?code=${encodeURIComponent(userCode)}`))
      if (answer === 'Copy the code') vscode.env.clipboard.writeText(userCode)
    })
  }

  session(status) {
    return { id: status.deviceId, accessToken: '', account: { id: status.account?.id || status.deviceId, label: status.account?.name || status.account?.email || 'Eloterm account' }, scopes: [] }
  }

  // VS Code asks for sessions; the token itself stays inside this extension.
  async getSessions() {
    const status = await this.client.status()
    return status.signedIn ? [this.session(status)] : []
  }

  // Signing in: with the GitHub or Microsoft account VS Code already has (VS Code asks the person to allow it), or with
  // a code in the browser for any other way (RFC 0012, RFC 0005).
  async createSession() {
    const choice = await this.vscode.window.showQuickPick(SIGN_IN_WAYS, { placeHolder: 'Sign in to Eloterm', ignoreFocusOut: true })
    if (!choice) throw new Error('Sign-in cancelled.')
    const status = choice.provider ? await this.signInWithEditor(choice.provider) : await this.client.signInWithCode()
    return this.session(status)
  }

  async signInWithEditor(provider) {
    const vscode = this.vscode
    if (provider === 'github') {
      const session = await vscode.authentication.getSession('github', ['read:user', 'user:email'], { createIfNone: true })
      return this.client.signInWithEditor('github', session.accessToken)
    }
    const session = await vscode.authentication.getSession('microsoft', ['openid', 'profile', 'email', 'offline_access'], { createIfNone: true })
    if (!session.idToken) throw new Error('VS Code did not give a Microsoft ID token. Sign in with a code instead.')
    return this.client.signInWithEditor('microsoft', session.idToken)
  }

  async removeSession() {
    await this.client.signOut()
  }

  token() {
    return this.client.token()
  }
}

module.exports = { ElotermAuth, PROVIDER, SIGN_IN_WAYS, serverFor }
