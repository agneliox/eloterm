// Notices for finished commands (RFC 0003) in the real window: a command that ends in another tab is announced through
// the desktop's notification service, and clicking the notice opens its tab; a private tab stays silent. The service is a
// stand-in on a private D-Bus, so nothing pops up on this desktop. Linux only; needs a display, `npm run build`,
// dbus-run-session and Python's gi, skipped without them.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('ws')
const { tempDirs } = require('./helpers.cjs')

const repo = path.join(__dirname, '..')
const hasDisplay = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
const built = fs.existsSync(path.join(repo, 'dist', 'index.html'))
const hasBus = process.platform === 'linux'
  && spawnSync('dbus-run-session', ['--help']).status === 0
  && spawnSync('python3', ['-c', 'from gi.repository import Gio']).status === 0
const skip = !hasBus ? 'no dbus-run-session or Python gi' : !hasDisplay ? 'no display' : !built ? 'run npm run build first' : false
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(check, label, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out: ${label}`)
}

test('a command that ends in another tab is announced, and a click opens it', { skip, timeout: 60000 }, async () => {
  const root = tempDirs('notices')
  const home = path.join(root, 'home')
  fs.mkdirSync(home, { recursive: true })
  const paths = require('../electron/lib/paths.cjs')
  fs.mkdirSync(path.dirname(paths.settingsFile()), { recursive: true })
  fs.writeFileSync(paths.settingsFile(), JSON.stringify({ shellIntegration: true, updates: { auto: false }, notifications: { minSeconds: 1 } }))

  // a bus of its own that starts no services, so the desktop's keyring and the like are left alone
  const busConfig = path.join(root, 'bus.conf')
  fs.writeFileSync(busConfig, `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:tmpdir=${root}</listen><auth>EXTERNAL</auth>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`)
  const service = spawn('dbus-run-session', [`--config-file=${busConfig}`, '--', 'python3', path.join(__dirname, 'fake-notifications.py')], { stdio: ['pipe', 'pipe', 'ignore'] })
  const notices = []
  let address = null
  readline.createInterface({ input: service.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    if (message.address) address = message.address
    else notices.push(message)
  })

  const { HostClient } = require('../electron/lib/host-client.cjs')
  const askHost = async (message) => {
    const client = new HostClient()
    try {
      await client.connect({ spawnIfMissing: false })
      return await client.request(message)
    } finally {
      client.close()
    }
  }
  let app = null
  let ws = null
  try {
    await until(() => address, 'the notification service')
    const port = 9910 + Math.floor(Math.random() * 40)
    const env = { ...process.env, HOME: home, SHELL: '/bin/bash', ELOTERM_KEYCHAIN: 'memory', DBUS_SESSION_BUS_ADDRESS: address }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.VITE_DEV_SERVER_URL
    const flags = [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--ozone-override-screen-size=1400,900'] : []), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
    app = spawn(require('electron'), [repo, `--remote-debugging-port=${port}`, ...flags], { env, stdio: 'ignore' })
    const target = await until(async () => {
      try {
        return (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')
      } catch {
        return null
      }
    }, 'the window opened', 15000)
    ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve) => ws.on('open', resolve))
    let id = 0
    const evaluate = (expression) => new Promise((resolve) => {
      const n = ++id
      ws.on('message', function reply(raw) {
        const m = JSON.parse(raw)
        if (m.id !== n) return
        ws.off('message', reply)
        resolve(m.result?.result?.value)
      })
      ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
    })
    const list = () => askHost({ t: 'list' }).catch(() => [])
    const activeTab = () => evaluate(`[...document.querySelectorAll('.tab')].findIndex((t) => t.classList.contains('active'))`)
    const run = async (session, command) => askHost({ t: 'input', id: session.id, data: `${command}\r` })
    const ready = async (session) => {
      const marker = path.join(root, `ready-${session.id}`)
      await run(session, `touch ${marker}`)
      await until(() => fs.existsSync(marker), 'the shell is ready')
    }

    const [first] = await until(async () => { const l = await list(); return l.length === 1 && l }, 'the first shell')
    await ready(first)
    // a second tab, which becomes the open one
    await evaluate(`document.querySelector('button[aria-label="New terminal"]').click()`)
    await until(async () => (await list()).length === 2, 'the second shell')
    await until(async () => (await activeTab()) === 1, 'the second tab is open')
    await sleep(600) // the window saves its layout a moment after a change

    await run(first, 'sleep 1.2; (exit 3)')
    const notice = await until(() => notices[0], 'the notice')
    assert.equal(notice.title, 'Failed: sleep 1.2; (exit 3)')
    assert.match(notice.body, /^Exit code 3 after 1 s in /)
    assert.equal(await activeTab(), 1, 'the notice alone moves nothing')
    service.stdin.write(`click ${notice.id}\n`)
    await until(async () => (await activeTab()) === 0, 'the click opened the tab')

    // a private session stays silent, even though its tab is not the open one
    const secret = await askHost({ t: 'create', options: { name: 'diary', private: true, integration: true, cols: 80, rows: 24, cwd: home } })
    await ready(secret)
    const done = path.join(root, 'private-done')
    await run(secret, 'sleep 1.2')
    await run(secret, `touch ${done}`)
    await until(() => fs.existsSync(done), 'the private command ended')
    await sleep(500)
    assert.equal(notices.length, 1, 'nothing about the private tab')
  } finally {
    ws?.terminate()
    if (app) {
      const exited = new Promise((resolve) => app.once('exit', resolve))
      app.kill()
      const forced = setTimeout(() => app.kill('SIGKILL'), 5000)
      await exited
      clearTimeout(forced)
    }
    await askHost({ t: 'shutdown' }).catch(() => {})
    service.stdin.end()
  }
})
