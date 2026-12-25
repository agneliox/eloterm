// Narrow windows hide secondary information instead of covering the terminal (RFC 0004). This opens the real window
// (the built dist/), sets it to several widths and checks the rules: what disappears at 820 px and 560 px, that nothing
// covers the terminal text, that the tabs never run under the top actions, and that the page never scrolls sideways.
// Needs a display and `npm run build`; skipped without them.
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

test('narrow windows hide, never overlap', { skip: !hasDisplay ? 'no display' : !built ? 'run npm run build first' : false, timeout: 60000 }, async () => {
  const root = tempDirs('layout')
  const home = path.join(root, 'home')
  fs.mkdirSync(home, { recursive: true })
  const port = 9400 + Math.floor(Math.random() * 500)
  const env = { ...process.env, HOME: home, SHELL: '/bin/bash', ORBIT_KEYCHAIN: 'memory' }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VITE_DEV_SERVER_URL
  const electron = require('electron')
  // keep drawing when the window is hidden or the screen is locked, or nothing refits: a locked Wayland screen sends the
  // window no frames, so use X (XWayland) when it is there
  const flags = [...(process.env.DISPLAY ? ['--ozone-platform=x11'] : []), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
  const app = spawn(electron, [repo, `--remote-debugging-port=${port}`, ...flags], { env, stdio: 'ignore' })
  try {
    let target
    for (let i = 0; i < 60 && !target; i++) {
      try {
        target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')
      } catch {
        // not up yet
      }
      if (!target) await sleep(250)
    }
    assert.ok(target, 'the window opened')
    const ws = new WebSocket(target.webSocketDebuggerUrl)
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
    for (let i = 0; i < 40 && !(await evaluate(`Boolean(document.querySelector('.xterm-screen'))`)); i++) await sleep(250)
    // the side panel opens, so there is something to hide
    await evaluate(`document.querySelector('[aria-label="Toggle side panel"]') && !document.querySelector('.side-panel') && document.querySelector('[aria-label="Toggle side panel"]').click()`)

    const measure = () => evaluate(`(() => {
      const shown = (el) => Boolean(el) && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width } }
      const term = document.querySelector('.xterm-screen').getBoundingClientRect()
      const host = document.querySelector('.terminal-host') || document.querySelector('.xterm')
      // sample points across the terminal: each must belong to the terminal, not to something drawn over it
      const covered = []
      for (const fx of [0.05, 0.5, 0.95]) for (const fy of [0.05, 0.5, 0.95]) {
        const x = term.left + term.width * fx, y = term.top + term.height * fy
        if (x >= innerWidth || y >= innerHeight) continue
        const el = document.elementFromPoint(x, y)
        if (!el || !host.contains(el)) covered.push((el && (el.className || el.tagName)) + ' at ' + Math.round(x) + ',' + Math.round(y))
      }
      const tabs = document.querySelector('.tabs'), actions = document.querySelector('.top-actions')
      const statusbar = document.querySelector('.statusbar')
      return {
        width: innerWidth,
        sidePanel: shown(document.querySelector('.side-panel')),
        split: shown(document.querySelector('[aria-label="Split terminal"]')),
        theme: shown(document.querySelector('[aria-label="Toggle theme"]')),
        shell: shown(statusbar.querySelector('.status-shell')),
        encoding: shown(statusbar.querySelector('.status-encoding')),
        rail: box(document.querySelector('.rail')).width,
        terminalWidth: term.width,
        terminalInside: term.right <= Math.min(innerWidth, host.getBoundingClientRect().right) + 1 && term.left >= 0,
        termRight: term.right, hostRight: host.getBoundingClientRect().right,
        tabsBeforeActions: box(tabs).right <= box(actions).left + 1,
        statusFits: statusbar.scrollWidth <= statusbar.clientWidth + 1,
        sideways: document.scrollingElement.scrollWidth > innerWidth + 1,
        covered,
      }
    })()`)

    const results = {}
    for (const width of [1200, 800, 540, 420]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false })
      await sleep(Number(process.env.ORBIT_LAYOUT_WAIT || 400))
      results[width] = await measure()
      if (process.env.ORBIT_LAYOUT_DEBUG) console.log(width, JSON.stringify(results[width]))
    }

    for (const [width, r] of Object.entries(results)) {
      assert.deepEqual(r.covered, [], `${width} px: nothing covers the terminal`)
      assert.equal(r.sideways, false, `${width} px: the page does not scroll sideways`)
      assert.ok(r.terminalInside && r.terminalWidth > 200, `${width} px: the terminal stays inside the window`)
      assert.ok(r.tabsBeforeActions, `${width} px: the tabs stop before the top actions`)
    }
    assert.equal(results[1200].sidePanel, true, 'wide: the side panel shows')
    assert.equal(results[1200].shell && results[1200].encoding && results[1200].split && results[1200].theme, true, 'wide: everything shows')
    for (const width of [800, 540, 420]) assert.equal(results[width].sidePanel, false, `${width} px: the side panel is hidden`)
    assert.equal(results[800].split, true, '800 px: split still shows')
    for (const width of [540, 420]) {
      const r = results[width]
      assert.equal(r.split || r.theme, false, `${width} px: split and theme are hidden`)
      assert.equal(r.shell || r.encoding, false, `${width} px: the status bar drops the shell and encoding`)
      assert.ok(r.rail <= 42, `${width} px: the rail narrows`)
      assert.ok(r.statusFits, `${width} px: the status bar fits`)
    }

    ws.close()
  } finally {
    // close the window first (it would restart its host), then stop the test's own host through its socket
    const exited = new Promise((resolve) => app.once('exit', resolve))
    app.kill()
    await exited
    const { HostClient } = require('../electron/lib/host-client.cjs')
    const client = new HostClient()
    try {
      await client.connect({ spawnIfMissing: false })
      await client.request({ t: 'shutdown' }).catch(() => {})
    } catch {
      // no host was started
    }
    client.close()
  }
})
