// Accounts and sign-in (RFC 0005). Sign-in is optional. The app opens the Eloterm account service in the system browser
// (never a web view) with PKCE and a loopback return address, or, without a browser at hand, shows a device code.
// The device token is kept in the keychain (RFC 0010); the account's name and linked providers are cached in
// account.json so the window can show them offline.
const http = require('node:http')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const paths = require('../lib/paths.cjs')

const TOKEN = 'account.token'
const defaultCacheFile = () => path.join(paths.ensure(paths.dataDir()), 'account.json')

const s256 = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url')

class AccountClient {
  constructor({ settings, keychain, openExternal, onEvent = () => {}, cacheFile = defaultCacheFile(), deviceName = os.hostname(), useLink = () => false }) {
    this.useLink = useLink // true when the system sends eloterm:// links to this app (RFC 0005)
    this.waitingLink = null
    this.cacheFile = cacheFile
    this.deviceName = deviceName
    this.settings = settings
    this.keychain = keychain
    this.openExternal = openExternal
    this.onEvent = onEvent
  }

  readCache() {
    try {
      return JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'))
    } catch {
      return null
    }
  }

  writeCache(value) {
    if (value) fs.writeFileSync(this.cacheFile, JSON.stringify(value), { mode: 0o600 })
    else fs.rmSync(this.cacheFile, { force: true })
  }

  server() {
    return (process.env.ELOTERM_SERVER_URL || this.settings.get().account.server).replace(/\/$/, '')
  }

  token() {
    return this.keychain.getSecret(TOKEN)
  }

  async request(method, route, body, { auth = true } = {}) {
    const headers = { accept: 'application/json' }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (auth) {
      const token = await this.token()
      if (!token) throw new Error('Not signed in.')
      headers.authorization = `Bearer ${token}`
    }
    let response
    try {
      response = await fetch(`${this.server()}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    } catch {
      throw new Error(`Could not reach the Eloterm service at ${this.server()}.`)
    }
    const data = await response.json().catch(() => ({}))
    if (response.status === 401 && auth) {
      // the device was signed out elsewhere: forget it here too
      await this.forget()
      throw new Error('This device was signed out. Sign in again.')
    }
    if (!response.ok) throw Object.assign(new Error(data.error || `The Eloterm service answered ${response.status}.`), { status: response.status, data })
    return data
  }

  async status() {
    const cache = this.readCache()
    const signedIn = Boolean(cache && (await this.token()))
    return {
      signedIn,
      server: this.server(),
      account: signedIn ? cache.account : undefined,
      providers: signedIn ? cache.account?.providers ?? [] : undefined,
      deviceId: signedIn ? cache.deviceId : undefined,
    }
  }

  async refresh() {
    const data = await this.request('GET', '/account')
    this.writeCache({ server: this.server(), deviceId: data.deviceId, account: data.account })
    return this.status()
  }

  async save(result) {
    await this.keychain.setSecret(TOKEN, result.token)
    this.writeCache({ server: this.server(), deviceId: result.deviceId, account: result.account })
    this.onEvent({ type: 'signed-in' })
    return this.status()
  }

  async forget() {
    await this.keychain.deleteSecret(TOKEN)
    this.writeCache(null)
    this.onEvent({ type: 'signed-out' })
  }

  providers() {
    return this.request('GET', '/auth/providers', undefined, { auth: false })
  }

  // An eloterm://auth/callback link the system handed to the app: finishes the sign-in that waits for it.
  handleLink(link) {
    let url
    try {
      url = new URL(String(link))
    } catch {
      return false
    }
    if (url.protocol !== 'eloterm:' || url.host !== 'auth' || url.pathname !== '/callback' || !this.waitingLink) return false
    const waiting = this.waitingLink
    if (url.searchParams.get('state') !== waiting.state || !url.searchParams.get('code')) return false
    this.waitingLink = null
    waiting.resolve(url.searchParams.get('code'))
    return true
  }

  // Opens the service in the system browser and waits for it to come back: to the eloterm:// link when the system sends
  // those to this app, otherwise to a one-time loopback address (RFC 0005).
  browserFlow(params, timeoutMs = 5 * 60 * 1000) {
    if (this.useLink()) return this.linkFlow(params, timeoutMs)
    return new Promise((resolve, reject) => {
      const verifier = crypto.randomBytes(32).toString('base64url')
      const state = crypto.randomBytes(16).toString('base64url')
      let timer
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1')
        if (url.pathname !== '/callback') {
          res.writeHead(404)
          res.end()
          return
        }
        const ok = url.searchParams.get('state') === state && url.searchParams.get('code')
        res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' })
        res.end(`<!doctype html><meta charset="utf-8"><title>Eloterm</title><body style="font-family:system-ui;max-width:420px;margin:15vh auto;color-scheme:light dark"><h1 style="font-size:20px">${ok ? 'Signed in' : 'Sign-in failed'}</h1><p>${ok ? 'You can close this page and go back to Eloterm.' : 'Go back to Eloterm and try again.'}</p>`)
        clearTimeout(timer)
        server.close()
        if (ok) resolve({ code: url.searchParams.get('code'), verifier })
        else reject(new Error('The sign-in did not come back correctly. Try again.'))
      })
      server.listen(0, '127.0.0.1', () => {
        const redirect = `http://127.0.0.1:${server.address().port}/callback`
        const query = new URLSearchParams({ ...params, redirect_uri: redirect, code_challenge: s256(verifier), state })
        const url = `${this.server()}/auth/start?${query}`
        this.onEvent({ type: 'browser', url })
        Promise.resolve(this.openExternal(url)).catch(() => {})
      })
      timer = setTimeout(() => {
        server.close()
        reject(new Error('The sign-in took too long. Try again.'))
      }, timeoutMs)
    })
  }

  linkFlow(params, timeoutMs) {
    const verifier = crypto.randomBytes(32).toString('base64url')
    const state = crypto.randomBytes(16).toString('base64url')
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waitingLink?.state === state) this.waitingLink = null
        reject(new Error('The sign-in took too long. Try again.'))
      }, timeoutMs)
      this.waitingLink = { state, resolve: (code) => { clearTimeout(timer); resolve({ code, verifier }) } }
      const query = new URLSearchParams({ ...params, redirect_uri: 'eloterm://auth/callback', code_challenge: s256(verifier), state })
      const url = `${this.server()}/auth/start?${query}`
      this.onEvent({ type: 'browser', url })
      Promise.resolve(this.openExternal(url)).catch(() => {})
    })
  }

  async signIn(provider) {
    const { code, verifier } = await this.browserFlow({ provider })
    const result = await this.request('POST', '/auth/token', { code, code_verifier: verifier, device_name: this.deviceName }, { auth: false })
    return this.save(result)
  }

  async signInWithCode({ intervalMs, timeoutMs = 15 * 60 * 1000 } = {}) {
    const start = await this.request('POST', '/auth/device', { device_name: this.deviceName }, { auth: false })
    this.onEvent({ type: 'device-code', userCode: start.user_code, verificationUri: start.verification_uri })
    const started = Date.now()
    const wait = intervalMs ?? start.interval * 1000
    while (Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, wait))
      try {
        const result = await this.request('POST', '/auth/device/token', { device_code: start.device_code }, { auth: false })
        return this.save(result)
      } catch (error) {
        if (error.status !== 428) throw new Error(error.data?.error === 'expired_token' ? 'The code expired. Start again.' : error.message)
      }
    }
    throw new Error('The code expired. Start again.')
  }

  // Sign-in with an account the editor already has (RFC 0012): GitHub's access token or Microsoft's ID token from
  // VS Code, which the service accepts only when VS Code's own application was given it.
  async signInWithEditor(provider, token) {
    return this.save(await this.request('POST', '/auth/editor', { provider, token, device_name: this.deviceName }, { auth: false }))
  }

  async link(provider) {
    const { ticket } = await this.request('POST', '/account/link', {})
    const { code, verifier } = await this.browserFlow({ provider, link: ticket })
    await this.request('POST', '/auth/token', { code, code_verifier: verifier })
    return this.refresh()
  }

  async unlink(provider) {
    await this.request('DELETE', `/account/providers/${encodeURIComponent(provider)}`)
    return this.refresh()
  }

  devices() {
    return this.request('GET', '/devices')
  }

  // A one-time code another device trades for a token of its own: the QR code that adds a phone (RFC 0005).
  async createDeviceLink() {
    return this.request('POST', '/auth/device-link', {})
  }

  async cancelDeviceLink(code) {
    return this.request('POST', '/auth/device-link/cancel', { code })
  }

  async revokeDevice(id) {
    const status = await this.status()
    if (id === status.deviceId) return this.signOut()
    await this.request('DELETE', `/devices/${encodeURIComponent(id)}`)
    return true
  }

  // Signing out removes every Eloterm token from this device (RFC 0005).
  async signOut() {
    await this.request('POST', '/auth/signout').catch(() => {})
    await this.forget()
    return true
  }

  async deleteAccount() {
    await this.request('DELETE', '/account')
    await this.forget()
    return true
  }
}

let client = null

// Whether this copy takes eloterm:// links (RFC 0005): installed builds, or ELOTERM_PROTOCOL=1. A development build
// shares the installed app's desktop name, so the system can call it the default handler while links still go to the
// installed app; only a copy that takes them may wait for one.
function takesLinks(app, env = process.env) {
  return Boolean(app.isPackaged || env.ELOTERM_PROTOCOL === '1')
}
function linksReachApp(app, env = process.env) {
  return takesLinks(app, env) && app.isDefaultProtocolClient('eloterm')
}

function register({ ipcMain, settings, keychain, send, features }) {
  client = new AccountClient({
    settings,
    keychain,
    openExternal: (url) => require('electron').shell.openExternal(url),
    useLink: () => linksReachApp(require('electron').app),
    onEvent: (event) => {
      send('account:event', event)
      if (event.type === 'signed-in' || event.type === 'signed-out') features.emit('account', event.type)
    },
  })
  features.account = client
  ipcMain.handle('account:status', () => client.status())
  ipcMain.handle('account:providers', () => client.providers())
  ipcMain.handle('account:sign-in', (_event, provider) => client.signIn(String(provider)))
  ipcMain.handle('account:sign-in-device', () => client.signInWithCode())
  ipcMain.handle('account:link', (_event, provider) => client.link(String(provider)))
  ipcMain.handle('account:unlink', (_event, provider) => client.unlink(String(provider)))
  ipcMain.handle('account:devices', () => client.devices())
  ipcMain.handle('account:revoke-device', (_event, id) => client.revokeDevice(String(id)))
  ipcMain.handle('account:sign-out', () => client.signOut())
  ipcMain.handle('account:delete', () => client.deleteAccount())
  features.on('ready', () => {
    client.status().then((s) => s.signedIn && client.refresh()).catch(() => {})
  })
}

module.exports = { register, AccountClient, takesLinks, linksReachApp }
