// Command marks (RFC 0006) stay at the right edge of their terminal when it changes width, leave the screen with their
// lines, and do not show over a full-screen program. Drives the real window in temporary folders; needs a display and
// `npm run build`, skipped without them.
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

test('command marks keep to the right edge and scroll away', { skip: !hasDisplay ? 'no display' : !built ? 'run npm run build first' : false, timeout: 60000 }, async () => {
  const root = tempDirs('marks')
  const home = path.join(root, 'home')
  fs.mkdirSync(home, { recursive: true })
  // marks need shell integration, which a new profile has not answered yet (RFC 0006)
  fs.mkdirSync(process.env.ELOTERM_CONFIG_DIR, { recursive: true })
  fs.writeFileSync(path.join(process.env.ELOTERM_CONFIG_DIR, 'settings.json'), JSON.stringify({ shellIntegration: true }))
  const port = 9910 + Math.floor(Math.random() * 40)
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
    const count = (selector) => evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
    const type = async (text) => {
      await evaluate(`document.querySelector('.tab-panes:not([hidden]) .pane.focused .xterm-helper-textarea').focus()`)
      await send('Input.insertText', { text })
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    }

    // what a person sees: marks drawn inside the terminal, with their distance from its right edge
    const look = () => evaluate(`(() => {
      const screen = document.querySelector('.xterm-screen').getBoundingClientRect()
      const marks = [...document.querySelectorAll('.command-mark')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0)
      return { width: screen.width, gaps: marks.map((r) => Math.round(screen.right - r.right)) }
    })()`)
    // the text of each marked line
    const lines = () => evaluate(`(() => {
      const rows = [...document.querySelectorAll('.xterm-rows > div')]
      return [...document.querySelectorAll('.command-mark')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0)
        .sort((a, b) => a.top - b.top).map((r) => (rows.find((row) => Math.abs(row.getBoundingClientRect().top - r.top) < 4)?.textContent || '').trim().replace(/^.*[$#] /, ''))
    })()`)
    const marks = async () => (await look()).gaps.length

    await until(() => count('.tab-panes:not([hidden]) .xterm-screen'), 'the first terminal')
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 700, deviceScaleFactor: 1, mobile: false })
    if (!(await count('.side-panel'))) await evaluate(`document.querySelector('[aria-label="Toggle side panel"]').click()`)
    await sleep(1000)
    await type('true')
    await until(async () => (await marks()) === 1, 'a finished command gets a mark')
    await type('false')
    await until(async () => (await marks()) === 2, 'so does a failed one')

    assert.deepEqual(await lines(), ['true', 'false'], 'each mark is on its command line')

    const failures = []
    const start = await look()
    assert.ok(start.gaps.every((gap) => gap >= 0 && gap < 20), `the marks start at the right edge (${start.gaps} px)`)
    let width = start.width
    for (const change of ['closing', 'opening']) {
      await evaluate(`document.querySelector('[aria-label="Toggle side panel"]').click()`)
      await until(async () => Math.abs((await look()).width - width) > 100, `${change} the side panel resizes the terminal`)
      await sleep(300)
      const now = await look()
      width = now.width
      if (now.gaps.length !== 2 || now.gaps.some((gap) => Math.abs(gap - start.gaps[0]) > 1)) failures.push(`${change} the side panel leaves the marks ${now.gaps} px from the edge, not ${start.gaps[0]}`)
    }

    // a full-screen program (vim, less) uses the other screen, where no command was run
    await type(`printf '\\033[?1049h'; echo other; sleep 2; printf '\\033[?1049l'`)
    await sleep(1000)
    if (await marks()) failures.push('marks show over a full-screen program')
    await until(async () => (await marks()) === 3, 'the marks come back when it ends')

    // marks leave with their lines
    await type('seq 200')
    await sleep(1000)
    const left = await marks()
    if (left) failures.push(`${left} marks stay on screen after their lines scrolled away`)
    await type('true')
    await sleep(1000)
    if ((await marks()) !== left + 1) failures.push('a later command does not get its own mark')
    assert.deepEqual(failures, [])

    // quick commands whose output comes in one piece with the next prompt
    await type('clear')
    await sleep(500)
    for (const n of [1, 2, 3, 4]) await type(`echo a${n}; echo b`)
    await until(async () => (await marks()) >= 4, 'each quick command gets a mark')
    assert.deepEqual((await lines()).slice(-4), [1, 2, 3, 4].map((n) => `echo a${n}; echo b`), 'each mark is on its command line')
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
