// When the Eloterm host is replaced while the window is open (Restart background process, or a crash), its shells are
// gone. Every pane must get a new shell in its place and folder, and typing must reach it (RFC 0002, RFC 0003).
// Drives the real window in temporary folders; needs a display and `npm run build`, skipped without them.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const WebSocket = require('ws')
const { tempDirs } = require('./helpers.cjs')

const repo = path.join(__dirname, '..')
const hasDisplay = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
const built = fs.existsSync(path.join(repo, 'dist', 'index.html'))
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

test('panes get new shells when the host is replaced', { skip: !hasDisplay ? 'no display' : !built ? 'run npm run build first' : false, timeout: 60000 }, async () => {
  const root = tempDirs('reconnect')
  const home = path.join(root, 'home')
  const work = path.join(home, 'work')
  fs.mkdirSync(work, { recursive: true })
  const port = 9950 + Math.floor(Math.random() * 40)
  const env = { ...process.env, HOME: home, SHELL: '/bin/bash', ELOTERM_KEYCHAIN: 'memory' }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VITE_DEV_SERVER_URL
  const { HostClient } = require('../electron/lib/host-client.cjs')
  const flags = [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--ozone-override-screen-size=1400,900'] : []), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
  const app = spawn(require('electron'), [repo, `--remote-debugging-port=${port}`, ...flags], { env, stdio: 'ignore' })
  // the test's own host, through its socket in the temporary folder
  const askHost = async (message) => {
    const client = new HostClient()
    try {
      await client.connect({ spawnIfMissing: false })
      return await client.request(message)
    } finally {
      client.close()
    }
  }
  let ws = null
  try {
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
    const send = (method, params) => new Promise((resolve) => {
      const n = ++id
      ws.on('message', function reply(raw) {
        const m = JSON.parse(raw)
        if (m.id === n) {
          ws.off('message', reply)
          resolve(m.result)
        }
      })
      ws.send(JSON.stringify({ id: n, method, params }))
    })
    const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value
    const list = () => askHost({ t: 'list' }).catch(() => [])
    const count = (selector) => evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
    const type = async (text) => {
      await evaluate(`document.querySelector('.tab-panes:not([hidden]) .pane.focused .xterm-helper-textarea').focus()`)
      await send('Input.insertText', { text })
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    }

    await until(() => count('.tab-panes:not([hidden]) .xterm-screen'), 'the first terminal')
    await until(async () => (await list()).length === 1, 'the first shell')
    await type(`cd ${work} && touch before`)
    await until(() => fs.existsSync(path.join(work, 'before')), 'typing works before')
    // without shell integration the window asks for the focused pane's folder every 3 s
    await sleep(3500)
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', modifiers: 2 | 8, key: 'D', code: 'KeyD', windowsVirtualKeyCode: 68 })
    const before = await until(async () => { const l = await list(); return l.length === 2 && l }, 'the split')
    await until(async () => (await count('.tab-panes:not([hidden]) .pane-slot')) === 2, 'two panes')

    const hostBefore = (await askHost({ t: 'hello' })).pid
    await askHost({ t: 'shutdown' })
    const after = await until(async () => { const l = await list(); return l.length === 2 && l }, 'a new shell for each pane')
    assert.notEqual((await askHost({ t: 'hello' })).pid, hostBefore, 'a new host runs')
    assert.ok(after.every((s) => !before.some((b) => b.id === s.id)), 'the shells are new')
    assert.deepEqual(after.map((s) => s.cwd), [work, work], 'in the same folders')
    await sleep(500)
    assert.equal(await count('.tab-panes:not([hidden]) .pane-slot'), 2, 'the split is kept')
    assert.equal(await count('.tab'), 1, 'no extra tabs')

    await type('touch after')
    await until(() => fs.existsSync(path.join(work, 'after')), 'typing reaches the new shell')
    assert.equal(await count('.pane-note'), 0, 'no pane says it cannot be typed in')
  } finally {
    ws?.terminate()
    // close the window first (it would restart its host), then stop the test's own host
    const exited = new Promise((resolve) => app.once('exit', resolve))
    app.kill()
    const forced = setTimeout(() => app.kill('SIGKILL'), 5000)
    await exited
    clearTimeout(forced)
    await askHost({ t: 'shutdown' }).catch(() => {})
  }
})
