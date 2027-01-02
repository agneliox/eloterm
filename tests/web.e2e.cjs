// End to end: Eloterm, the web client and an Eloterm server, with a real browser (RFC 0005, RFC 0009).
//
//   npm run test:e2e                              # starts its own Eloterm server on localhost
//   npm run test:e2e -- https://eloterm.example.com # tests a deployed server (makes a test account, deletes it at the end)
//
// Two copies of the desktop app run in their own folders with a memory keychain; a headless Chrome with a virtual
// passkey authenticator stands in for the person's browser (the app's sign-in pages are caught, never opened in the
// real browser). Flow A: the app signs in with a passkey (a new account), shares its sessions, the web client signs in
// with the same passkey, opens the machine, is allowed in the app after comparing fingerprints, and runs a command.
// Flow B: a second app signs in with a code entered on the server's /device page (passkey there), and the same again.
// Flow C: a new phone (the browser with nothing stored) opens the second app's pairing QR code: it is signed in and let
// in without a passkey or the Allow step, runs a command, and the same QR code is refused a second time.
// Flow D: that phone turns notices on, gets a test and then one for a command that failed while nobody was at the
// computer, through the browser's real push service (left out, and said so, where the browser gets no push address).
// Flow E: an agent in the app (with a fake model) asks; the phone, at phone size, is told, allows one step, skips the
// next and reads the change.
// Needs a display, Chrome or Chromium, and `npm run build`. Not part of `npm test`: it is slow and can use the network.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { spawn, execFileSync } = require('node:child_process')
const WebSocket = require('ws')

const REPO = path.join(__dirname, '..')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'eloterm-e2e-'))
const SHOTS = path.join(ROOT, 'shots')
fs.mkdirSync(SHOTS)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)
const children = []

function findChrome() {
  for (const name of [process.env.CHROME, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].filter(Boolean)) {
    try {
      return execFileSync('which', [name], { encoding: 'utf8' }).trim()
    } catch {
      // try the next one
    }
  }
  return null
}

// A DevTools connection to one page.
class Page {
  static async open(port, timeout = 30000) {
    const end = Date.now() + timeout
    let target
    while (!target && Date.now() < end) {
      target = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((list) => list.find((t) => t.type === 'page')).catch(() => null)
      if (!target) await sleep(250)
    }
    if (!target) throw new Error(`no page on DevTools port ${port}`)
    const page = new Page()
    page.ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false })
    page.id = 0
    page.waiting = new Map()
    page.ws.on('message', (raw) => {
      const m = JSON.parse(raw)
      const w = m.id && page.waiting.get(m.id)
      if (!w) return
      page.waiting.delete(m.id)
      if (m.error) w.reject(new Error(`${w.method}: ${m.error.message}`))
      else w.resolve(m.result)
    })
    await new Promise((resolve, reject) => { page.ws.on('open', resolve); page.ws.on('error', reject) })
    await page.send('Page.enable')
    return page
  }

  send(method, params = {}) {
    const n = ++this.id
    return new Promise((resolve, reject) => {
      this.waiting.set(n, { resolve, reject, method })
      this.ws.send(JSON.stringify({ id: n, method, params }))
    })
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }

  async waitFor(expression, what, timeout = 20000) {
    const end = Date.now() + timeout
    let last
    while (Date.now() < end) {
      try {
        last = await this.eval(expression)
        if (last) return last
      } catch (error) {
        last = error.message // a page between two addresses throws
      }
      await sleep(250)
    }
    throw new Error(`timed out waiting for ${what} (last: ${String(JSON.stringify(last)).slice(0, 200)})`)
  }

  // clicks the first visible, enabled button whose text contains `text`
  async click(text, scope = 'document') {
    const find = `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(text)}) && !b.disabled && b.offsetParent !== null)`
    await this.waitFor(`Boolean(${find})`, `the button "${text}"`)
    await this.eval(`${find}.click()`)
  }

  async go(url) {
    await this.send('Page.navigate', { url })
    await sleep(300)
    await this.waitFor(`document.readyState === 'complete' && location.href !== 'about:blank'`, url)
    await sleep(200) // the page's own script attaches its handlers
  }

  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' }).catch(() => null)
    if (r) fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'))
  }
}

// A copy of the desktop app with its own folders; its sign-in pages are written to a file instead of being opened.
async function startApp(name, server) {
  const dir = path.join(ROOT, name)
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(path.join(dir, 'home'), { recursive: true })
  fs.mkdirSync(bin)
  const opened = path.join(dir, 'opened.txt')
  fs.writeFileSync(path.join(bin, 'xdg-open'), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`, { mode: 0o755 })
  // stands in for GNOME's idle time, so the test says whether the computer is being used
  const idleFile = path.join(dir, 'idle')
  fs.writeFileSync(idleFile, '0')
  fs.writeFileSync(path.join(bin, 'gdbus'), `#!/bin/sh\ncase "$*" in *GetIdletime*) echo "(uint64 $(cat '${idleFile}'),)";; *) echo "(false,)";; esac\n`, { mode: 0o755 })
  const env = {
    ...process.env,
    HOME: path.join(dir, 'home'),
    XDG_CONFIG_HOME: path.join(dir, 'xdg-config'),
    XDG_DATA_HOME: path.join(dir, 'xdg-data'),
    ELOTERM_CONFIG_DIR: path.join(dir, 'config'),
    ELOTERM_DATA_DIR: path.join(dir, 'data'),
    ELOTERM_RUNTIME_DIR: path.join(dir, 'run'),
    ELOTERM_KEYCHAIN: 'memory',
    ELOTERM_SERVER_URL: server,
    SHELL: '/bin/bash',
    PATH: `${bin}:${process.env.PATH}`,
    BROWSER: path.join(bin, 'xdg-open'),
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VITE_DEV_SERVER_URL
  const port = 9500 + Math.floor(Math.random() * 400)
  // drawn off screen on Linux: a window on the desktop would take what the person is typing meanwhile
  const flags = [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--ozone-override-screen-size=1400,900'] : []), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
  const out = fs.openSync(path.join(dir, 'app.log'), 'a')
  children.push(spawn(require('electron'), [REPO, `--remote-debugging-port=${port}`, ...flags], { env, stdio: ['ignore', out, out] }))
  const page = await Page.open(port)
  await page.waitFor(`Boolean(document.querySelector('.xterm-screen'))`, 'the terminal')
  const lines = () => (fs.existsSync(opened) ? fs.readFileSync(opened, 'utf8').split('\n').filter(Boolean) : [])
  return {
    name,
    page,
    home: env.HOME,
    setIdle: (ms) => fs.writeFileSync(idleFile, String(ms)),
    socket: path.join(env.ELOTERM_RUNTIME_DIR, 'host.sock'),
    lines,
    async nextOpened(before) {
      const end = Date.now() + 15000
      while (Date.now() < end) {
        const all = lines()
        if (all.length > before) return all[all.length - 1]
        await sleep(200)
      }
      throw new Error(`${name} did not open a sign-in page`)
    },
    async openAccount() {
      await page.eval(`void (document.querySelector('.account-panel') || document.querySelector('[aria-label^="Account and sync"]').click())`)
      await page.waitFor(`Boolean(document.querySelector('.account-panel'))`, 'the Account panel')
    },
    async share() {
      await this.openAccount()
      await page.eval(`[...document.querySelectorAll('.account-panel label')].find((l) => l.textContent.includes('Share running sessions')).querySelector('input').click()`)
      await page.waitFor(`document.querySelector('.account-panel').innerText.includes('Connected.')`, '"Connected." in the app')
    },
  }
}

// A headless Chrome with a virtual passkey authenticator: the person's browser, for sign-in pages and the web client.
async function startBrowser(chrome) {
  const port = 9950 + Math.floor(Math.random() * 40)
  const out = fs.openSync(path.join(ROOT, 'chrome.log'), 'a')
  children.push(spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(ROOT, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--window-size=1100,800', 'about:blank'], { stdio: ['ignore', out, out] }))
  const page = await Page.open(port)
  await page.send('WebAuthn.enable', { enableUI: false })
  await page.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return page
}

const webToken = `localStorage.getItem('orbit.token')`
const webRows = `(document.querySelector('.web-terminal .xterm-rows')?.innerText || '')`

// The web client, signed in: opens the app's machine, is allowed in the app after the fingerprints are compared, and
// runs a command in the machine's shell.
async function openFromWeb(browser, app, server, label) {
  await browser.go(`${server}/web/`)
  await browser.waitFor(`document.body.innerText.includes('Your machines')`, 'the machine list')
  const hostId = await app.page.eval(`window.eloterm.sync.remoteStatus().then((s) => s.hostId)`)
  const hosts = await browser.waitFor(`fetch('/hosts', { headers: { authorization: 'Bearer ' + ${webToken} } }).then((r) => r.json()).then((h) => h.some((x) => x.id === ${JSON.stringify(hostId)}) && h)`, 'the machine online')
  await browser.click('Refresh')
  await sleep(500)
  await browser.click(hosts.find((h) => h.id === hostId).name, `document.querySelector('main')`)
  const waiting = await browser.waitFor(`document.querySelector('.web-box')?.innerText`, 'the request to be allowed')
  const browserPrint = /This browser: (\S+ \S+ \S+ \S+)/.exec(waiting)?.[1]
  const machinePrint = /The machine: (\S+ \S+ \S+ \S+)/.exec(waiting)?.[1]
  await browser.shot(`${label}-web-waiting`)

  // the app counts the request on the Account button and shows both fingerprints next to Allow
  await app.page.waitFor(`document.querySelector('.rail-badge')?.textContent === '1'`, 'the waiting count on the Account button')
  await app.openAccount()
  await app.page.waitFor(`[...document.querySelectorAll('.account-panel button')].some((b) => b.textContent === 'Allow')`, 'Allow in the app')
  const panel = await app.page.eval(`document.querySelector('.account-panel').innerText`)
  await app.page.shot(`${label}-app-request`)
  if (!browserPrint || !panel.includes(browserPrint)) throw new Error(`the app does not show the browser's fingerprint ${browserPrint}`)
  if (!machinePrint || !panel.includes(machinePrint)) throw new Error(`the app does not show its own fingerprint ${machinePrint}`)
  await app.page.click('Allow', `document.querySelector('.account-panel')`)
  await app.page.waitFor(`!document.querySelector('.rail-badge')`, 'the waiting count to clear')

  await browser.waitFor(`${webRows}.includes('$')`, 'a prompt in the web terminal')
  const marker = `eloterm-${label}-${Date.now() % 100000}`
  const started = Date.now()
  await browser.eval(`document.querySelector('.web-terminal .xterm-helper-textarea').focus()`)
  await browser.send('Input.insertText', { text: `echo ${marker}-$((6*7))` })
  await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await browser.waitFor(`${webRows}.includes(${JSON.stringify(`${marker}-42`)})`, 'the output in the web terminal')
  log(`  ${label}: typed in the browser, the machine's output came back in ${Date.now() - started} ms; fingerprints ${browserPrint} / ${machinePrint}`)
  await browser.shot(`${label}-web-terminal`)
  // the terminal fits the page: nothing sticks out, so the page never scrolls (RFC 0004)
  const outside = await browser.eval(`[...document.querySelectorAll('.web-app *')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5 }).map((e) => String(e.className || e.tagName)).slice(0, 4)`)
  if (outside.length) throw new Error(`the web terminal is bigger than the page: ${outside.join(', ')}`)
  // one device types at a time (RFC 0009): the app says so, typing in the app takes control back, and the note goes when
  // the browser in control leaves
  const note = `(document.querySelector('.pane-note')?.textContent || '')`
  await app.page.waitFor(`${note}.includes('Another device is typing')`, 'the note in the app that another device is typing')
  await app.page.shot(`${label}-app-other-device`)
  await app.page.eval(`document.querySelector('.pane.focused .xterm-helper-textarea').focus()`)
  await app.page.send('Input.insertText', { text: `echo back-$((6*7))` })
  await app.page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await app.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await browser.waitFor(`${webRows}.includes('back-42')`, 'what was typed in the app after taking control')
  await app.page.waitFor(`${note} === ''`, 'the note to go once the app types')
  await browser.click('Take control')
  await app.page.waitFor(`${note}.includes('Another device is typing')`, 'the note when the browser takes control')
  await browser.click('Disconnect')
  await app.page.waitFor(`${note} === ''`, 'the note to go when the browser leaves')
}

// A model that asks for two commands, then says it is done (an OpenAI-compatible server, as Ollama is).
function fakeModel() {
  const replies = [
    { command: 'echo allowed > proof.txt', reason: 'To leave a proof.' },
    { command: 'echo skipped > never.txt', reason: 'To see it refused.' },
  ]
  const server = require('node:http').createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d })
    req.on('end', () => {
      const turn = (JSON.parse(body || '{}').messages ?? []).filter((m) => m.role === 'tool').length
      const call = replies[turn]
      const delta = call ? { tool_calls: [{ index: 0, id: `c${turn}`, function: { name: 'run_command', arguments: JSON.stringify(call) } }] } : { content: 'The proof is written.' }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: call ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`)
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() })))
}

async function stopHost(socket) {
  if (!fs.existsSync(socket)) return
  await new Promise((resolve) => {
    const s = net.connect(socket)
    s.on('connect', () => s.write(`${JSON.stringify({ t: 'hello', rid: 1 })}\n${JSON.stringify({ t: 'shutdown', rid: 2 })}\n`))
    s.on('error', resolve)
    s.on('close', resolve)
    setTimeout(resolve, 3000)
  })
}

async function main() {
  const chrome = findChrome()
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return console.log('skipped: no display')
  if (!chrome) return console.log('skipped: no Chrome or Chromium (set CHROME)')
  if (!fs.existsSync(path.join(REPO, 'dist', 'web.html'))) return console.log('skipped: run npm run build first')

  let local = null
  let server = process.argv[2]?.replace(/\/$/, '')
  if (!server) {
    // passkeys need a name and a secure page: localhost counts (RFC 0005)
    const { ElotermServer } = require('../server/index.cjs')
    local = new ElotermServer({ dbFile: path.join(ROOT, 'server.sqlite') })
    const port = await local.listen(0, '::')
    local.publicUrl = server = `http://localhost:${port}`
  }
  log(`server ${server}; files in ${ROOT}`)

  const browser = await startBrowser(chrome)
  const apps = []
  const results = []
  const step = async (name, run) => {
    try {
      await run()
      results.push(`✔ ${name}`)
      log(`✔ ${name}`)
    } catch (error) {
      results.push(`✘ ${name}: ${error.message}`)
      log(`✘ ${name}: ${error.message}`)
      await browser.shot(`failed-browser`)
      for (const a of apps) await a.page.shot(`failed-${a.name}`)
      throw error
    }
  }
  const accountName = `E2E test ${Date.now() % 100000}`
  try {
    // ---- A: passkey ----
    let a
    await step('A1 the app starts', async () => { a = await startApp('appA', server); apps.push(a) })
    await step('A2 the app signs in with a passkey, making a new account', async () => {
      await a.openAccount()
      const before = a.lines().length
      await a.page.click('Sign in with Passkey')
      await browser.go(await a.nextOpened(before))
      await browser.eval(`document.getElementById('name').value = ${JSON.stringify(accountName)}`)
      await browser.click('Create an account with a passkey')
      await browser.waitFor(`location.hostname === '127.0.0.1' && document.body.innerText.includes('Signed in')`, 'the return to the app')
      await a.page.waitFor(`document.querySelector('.account-panel h2')?.innerText === ${JSON.stringify(accountName)}`, 'the account in the app')
    })
    await step('A3 the app shares its sessions through the relay', () => a.share())
    await step('A4 the web client signs in with the same passkey', async () => {
      await browser.go(`${server}/web/`)
      await browser.click('Sign in with Passkey')
      await browser.waitFor(`location.pathname === '/auth/start' && document.readyState === 'complete'`, 'the passkey page')
      await sleep(200)
      await browser.click('Sign in with a passkey')
      await browser.waitFor(`location.pathname === '/web/' && document.body.innerText.includes('Your machines')`, 'the web client signed in')
    })
    await step('A5 the web client opens the machine, is allowed, runs a command', () => openFromWeb(browser, a, server, 'A'))
    await step('A6 the app signs out and goes offline', async () => {
      await a.page.eval(`window.eloterm.account.signOut()`)
      await browser.waitFor(`fetch('/hosts', { headers: { authorization: 'Bearer ' + ${webToken} } }).then((r) => r.json()).then((h) => h.length === 0)`, 'the machine to go offline')
    })

    // ---- B: code ----
    let b
    await step('B1 a second app starts', async () => { b = await startApp('appB', server); apps.push(b) })
    await step('B2 the app signs in with a code entered on /device, with the passkey', async () => {
      await b.openAccount()
      await b.page.click('Sign in with a code')
      await b.page.waitFor(`Boolean(document.querySelector('.device-code .big-code'))`, 'the code in the app')
      const code = await b.page.eval(`document.querySelector('.device-code .big-code').innerText`)
      const where = await b.page.eval(`document.querySelector('.device-code strong').innerText`)
      const qr = await b.page.eval(`document.querySelector('.device-code svg.qr')?.dataset.text`)
      if (qr !== `${where}?code=${encodeURIComponent(code)}`) throw new Error(`the sign-in QR code holds ${qr}`)
      await browser.go(where)
      await browser.eval(`document.querySelector('input[name=user_code]').value = ${JSON.stringify(code.toLowerCase())}`)
      await browser.click('Passkey', `document.querySelector('form')`)
      await browser.waitFor(`location.pathname === '/auth/start' && Boolean(document.getElementById('signin')) && document.readyState === 'complete'`, 'the passkey page')
      await sleep(200)
      await browser.click('Sign in with a passkey')
      await browser.waitFor(`location.pathname === '/auth/signed-in'`, 'the signed-in page')
      await b.page.waitFor(`document.querySelector('.account-panel h2')?.innerText === ${JSON.stringify(accountName)}`, 'the account in the app')
    })
    await step('B3 the second app shares its sessions', () => b.share())
    await step('B4 the web client opens the second machine, is allowed, runs a command', () => openFromWeb(browser, b, server, 'B'))

    // ---- C: pairing QR code ----
    let pairUrl
    const freshPhone = async () => {
      await browser.go(`${server}/health`) // another page, so the QR address is a real page load, not a jump within /web/
      await browser.eval(`localStorage.clear(); sessionStorage.clear()`)
    }
    await step('C1 a new phone scans the pairing QR code: signed in and let in, no passkey, no Allow', async () => {
      await b.openAccount()
      await b.page.click('Pair a phone with a QR code')
      pairUrl = await b.page.waitFor(`document.querySelector('.pairing svg.qr')?.dataset.text`, 'the pairing QR code')
      if (!pairUrl.startsWith(`${server}/web/#pair=`)) throw new Error(`the QR code holds ${pairUrl}`)
      await b.page.shot('C-app-qr')
      await freshPhone()
      await browser.go(pairUrl)
      if ((await browser.eval('location.hash')) !== '') throw new Error('the pairing secret stayed in the address bar')
      await browser.waitFor(`${webRows}.includes('$')`, 'a prompt in the web terminal')
      const marker = `eloterm-C-${Date.now() % 100000}`
      await browser.eval(`document.querySelector('.web-terminal .xterm-helper-textarea').focus()`)
      await browser.send('Input.insertText', { text: `echo ${marker}-$((6*7))` })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await browser.waitFor(`${webRows}.includes(${JSON.stringify(`${marker}-42`)})`, 'the output in the web terminal')
      await browser.shot('C-web-terminal')
      await b.page.waitFor(`document.querySelector('.account-panel').innerText.includes('joined your account')`, '"joined your account" in the app')
      if (await b.page.eval(`Boolean(document.querySelector('.rail-badge'))`)) throw new Error('the app asked for Allow anyway')
      await browser.click('Disconnect')
    })
    // ---- D: notices on the phone, through the browser's real push service ----
    const shown = `navigator.serviceWorker.ready.then((r) => r.getNotifications()).then((l) => l.map((n) => ({ title: n.title, body: n.body, data: n.data })))`
    let online = true
    await step('D1 the phone turns notices on and a test arrives', async () => {
      await browser.send('Browser.grantPermissions', { origin: server, permissions: ['notifications'] })
      await browser.go(`${server}/web/`)
      const hostId = await b.page.eval(`window.eloterm.sync.remoteStatus().then((s) => s.hostId)`)
      const name = await browser.waitFor(`fetch('/hosts', { headers: { authorization: 'Bearer ' + ${webToken} } }).then((r) => r.json()).then((h) => h.find((x) => x.id === ${JSON.stringify(hostId)})?.name)`, 'the machine')
      await browser.click(name, `document.querySelector('main')`)
      await browser.click('Notifications')
      await browser.click('Turn on notifications')
      const answer = () => browser.waitFor(`document.querySelector('.web-notices [role=status]')?.textContent`, 'an answer', 35000)
      let said = await answer()
      if (said.includes('did not answer')) { // the push service fails now and then; the page says so, and a second try works
        await browser.click('Turn on notifications')
        said = await answer()
      }
      await browser.shot('D-web-notices')
      if (/push service|Registration failed/i.test(said)) {
        online = false
        log(`  not tested: this browser got no push address (${said})`)
        return
      }
      if (said !== 'Notifications are on.') throw new Error(said)
      await sleep(300)
      const over = await browser.eval(`document.documentElement.scrollHeight - innerHeight`)
      if (over > 0) throw new Error(`the notifications panel makes the page ${over} px too tall`)
      await browser.click('Send a test')
      await browser.waitFor(`${shown}.then((l) => l.some((n) => n.title === 'Notifications work'))`, 'the test notice')
      await b.openAccount()
      await b.page.waitFor(`document.querySelector('.account-panel').innerText.includes('gets notifications')`, 'the phone marked in the app')
    })
    await step('D2 a command that ends while nobody is at the computer is announced, and opens its terminal', async () => {
      if (!online) return
      await b.page.eval(`window.eloterm.settings.update({ shellIntegration: true, notifications: { minSeconds: 1 } })`)
      await b.page.eval(`document.querySelector('button[aria-label="New terminal"]').click()`)
      await sleep(2500)
      const list = await b.page.eval(`window.eloterm.host.request({ t: 'list' })`)
      const session = list.at(-1).id
      b.setIdle(5000)
      const run = (command) => b.page.eval(`window.eloterm.host.request({ t: 'input', id: ${JSON.stringify(session)}, data: ${JSON.stringify(`${command}\r`)} })`)
      await run('sleep 1.2; echo here')
      await sleep(3500)
      await run('sleep 1.3; (exit 4)')
      b.setIdle(200000)
      const notice = await browser.waitFor(`${shown}.then((l) => l.find((n) => n.title.startsWith('Failed')))`, 'the notice', 40000)
      if (notice.title !== 'Failed: sleep 1.3; (exit 4)' || !notice.body.startsWith('Exit code 4 after 1 s in ')) throw new Error(JSON.stringify(notice))
      if (notice.data.session !== session) throw new Error('the notice names another terminal')
      await browser.go(`${server}/health`)
      await browser.go(`${server}/web/#open=${notice.data.host}.${notice.data.session}`)
      await browser.waitFor(`${webRows}.includes('exit 4')`, 'the terminal of the notice')
      if ((await browser.eval('location.hash')) !== '') throw new Error('the address keeps the ids')
      await browser.click('Disconnect')
    })
    // ---- E: following and answering an agent from the phone ----
    await step('E1 an agent asks; the phone hears of it, allows one step, skips the next, and sees the change', async () => {
      const model = await fakeModel()
      const work = path.join(b.home, 'work')
      fs.mkdirSync(work)
      execFileSync('git', ['init', '-q', work])
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
      try {
        b.setIdle(0)
        await b.page.eval(`window.eloterm.settings.update({ ai: { provider: 'ollama', models: { ollama: 'fake' }, baseUrls: { ollama: ${JSON.stringify(model.url)} } } })`)
        const hostId = await b.page.eval(`window.eloterm.sync.remoteStatus().then((s) => s.hostId)`)
        // off at first: the phone says where to turn it on
        await browser.go(`${server}/health`)
        await browser.go(`${server}/web/#open=${hostId}.agents`)
        await browser.waitFor(`document.querySelector('.web-agents')?.innerText.includes('To follow agents here')`, 'the note that it is off')
        await b.openAccount()
        await b.page.eval(`[...document.querySelectorAll('.account-panel label')].find((l) => l.textContent.includes('follow AI agents')).querySelector('input').click()`)
        await browser.waitFor(`document.querySelector('.web-agents')?.innerText.includes('No agents since')`, 'the empty list, without reloading')

        // started in the Assistant panel, in the work folder
        await b.page.eval(`window.eloterm.host.request({ t: 'list' }).then((l) => window.eloterm.host.request({ t: 'input', id: l.at(-1).id, data: ${JSON.stringify(`cd ${work}\r`)} }))`)
        await sleep(600)
        await b.page.eval(`document.querySelector('.rail [aria-label^="Assistant"], [aria-label^="Assistant"]').click()`)
        await b.page.click('Agent', `document.querySelector('.ai-modes')`)
        await b.page.eval(`document.querySelector('.ai-input textarea, .assistant-panel textarea, textarea:not(.xterm-helper-textarea)').focus()`)
        await b.page.send('Input.insertText', { text: 'Write a proof' })
        await b.page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
        await b.page.waitFor(`document.querySelector('[role=alertdialog]')?.innerText.includes('proof.txt')`, 'the question in the app')
        b.setIdle(200000)
        if (online) {
          const notice = await browser.waitFor(`${shown}.then((l) => l.find((n) => n.title === 'An agent needs you'))`, 'the notice on the phone', 30000)
          if (!notice.body.startsWith('Run: echo allowed > proof.txt') || notice.data.session !== 'agents') throw new Error(JSON.stringify(notice))
        }
        await browser.waitFor(`document.querySelector('.web-ask pre')?.textContent === 'echo allowed > proof.txt'`, 'the question on the phone')
        await browser.shot('E-web-agent-asks')
        if (fs.existsSync(path.join(work, 'proof.txt'))) throw new Error('it ran before it was allowed')
        await browser.click('Allow once')
        await browser.waitFor(`document.querySelector('.web-ask pre')?.textContent === 'echo skipped > never.txt'`, 'the next question')
        if (fs.readFileSync(path.join(work, 'proof.txt'), 'utf8') !== 'allowed\n') throw new Error('the allowed command did not run')
        await b.page.waitFor(`document.querySelector('[role=alertdialog]')?.innerText.includes('never.txt')`, 'the app moving on to the next question')
        await browser.click('Skip')
        await browser.waitFor(`document.querySelector('.web-agent')?.innerText.includes('The proof is written.')`, 'the end')
        if (fs.existsSync(path.join(work, 'never.txt'))) throw new Error('the skipped command ran')
        await b.page.waitFor(`!document.querySelector('[role=alertdialog]')`, 'the question gone from the app')
        await browser.eval(`[...document.querySelectorAll('.web-agent details')].forEach((d) => { d.open = true })`)
        await browser.waitFor(`document.querySelector('.web-file summary')?.textContent === 'proof.txt (new)'`, 'the changed file')
        await browser.eval(`document.querySelector('.web-file').open = true`)
        await browser.waitFor(`document.querySelector('.web-file pre .added')?.textContent.includes('+allowed')`, 'its diff')
        await browser.shot('E-web-agent-done')
        const wide = await browser.eval(`document.querySelector('.web-agents').scrollWidth - document.querySelector('.web-agents').clientWidth + document.documentElement.scrollWidth - innerWidth`)
        if (wide > 0) throw new Error(`the page is ${wide} px too wide`)
        await browser.click('Notifications')
        await browser.waitFor(`Boolean(document.querySelector('.web-notices'))`, 'the notices')
        await sleep(400)
        await browser.shot('E-web-notices-phone')
        const reach = await browser.eval(`[...document.querySelectorAll('.web-action')].every((e) => { const r = e.getBoundingClientRect(); return r.right <= innerWidth && r.width >= 44 && r.height >= 44 })`)
        if (!reach) throw new Error('Notifications or Disconnect is out of reach on a phone')
        await b.openAccount()
        await sleep(300)
        await b.page.eval(`[...document.querySelectorAll('.account-panel label')].find((l) => l.textContent.includes('follow AI agents')).scrollIntoView({ block: 'center' })`)
        await b.page.shot('E-app')
        await browser.click('Disconnect')
      } finally {
        model.close()
        await browser.send('Emulation.clearDeviceMetricsOverride')
      }
    })
    await step('C2 the same QR code does not work a second time', async () => {
      await freshPhone()
      await browser.go(pairUrl)
      await browser.waitFor(`document.body.innerText.includes('expired or was already used')`, 'the refusal')
    })
  } catch {
    // listed below
  } finally {
    // the test account goes, whichever way the run ended: through an app still signed in, or the web client's device
    let gone = false
    for (const app of [...apps].reverse()) {
      if (gone) break
      gone = (await app.page.eval(`window.eloterm.account.status().then((s) => s.signedIn && window.eloterm.account.deleteAccount())`).catch(() => false)) === true
    }
    const token = await browser.eval(webToken).catch(() => null)
    if (token && !gone) await fetch(`${server}/account`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }).catch(() => {})
    if (token) log(`test account removed: ${(await fetch(`${server}/account`, { headers: { authorization: `Bearer ${token}` } })).status === 401}`)
    for (const c of children) c.kill('SIGTERM')
    await sleep(1000)
    for (const app of apps) await stopHost(app.socket) // the hosts outlive their windows by design (RFC 0002)
    if (local) local.close()
    console.log(`\n${results.join('\n')}\nScreenshots: ${SHOTS}`)
    process.exit(results.length === 15 && results.every((r) => r.startsWith('✔')) ? 0 : 1)
  }
}

main()
