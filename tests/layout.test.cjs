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
  const env = { ...process.env, HOME: home, SHELL: '/bin/bash', ELOTERM_KEYCHAIN: 'memory' }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VITE_DEV_SERVER_URL
  const electron = require('electron')
  // keep drawing when the window is hidden or the screen is locked, or nothing refits: a locked Wayland screen sends the
  // window no frames, so use X (XWayland) when it is there
  const flags = [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--ozone-override-screen-size=1400,900'] : []), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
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
      await sleep(Number(process.env.ELOTERM_LAYOUT_WAIT || 400))
      results[width] = await measure()
      if (process.env.ELOTERM_LAYOUT_DEBUG) console.log(width, JSON.stringify(results[width]))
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

    // Split panes (RFC 0003): real key presses split right and down; the panes tile the tab without overlapping, each
    // terminal fits its pane, a divider drags, closing a pane gives its space back, and a split with no room is refused.
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 700, deviceScaleFactor: 1, mobile: false })
    await sleep(400)
    const key = async (letter) => {
      await evaluate(`document.querySelector('.pane.focused .xterm-helper-textarea, .xterm-helper-textarea').focus()`)
      const base = { modifiers: 2 | 8, key: letter.toUpperCase(), code: `Key${letter.toUpperCase()}`, windowsVirtualKeyCode: letter.toUpperCase().charCodeAt(0) }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const panes = () => evaluate(`(() => {
      const area = document.querySelector('.tab-panes:not([hidden])').getBoundingClientRect()
      const slots = [...document.querySelectorAll('.tab-panes:not([hidden]) .pane-slot')].map((el) => {
        const r = el.getBoundingClientRect(), screen = el.querySelector('.xterm-screen')?.getBoundingClientRect() // none until a new pane's terminal is drawn
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, focused: Boolean(el.querySelector('.pane.focused')),
          fits: Boolean(screen) && screen.right <= r.right + 1 && screen.bottom <= r.bottom + 1 && screen.width > 50 }
      })
      return { area: { width: area.width, height: area.height }, slots, sashes: document.querySelectorAll('.tab-panes:not([hidden]) .sash').length,
        notice: document.querySelector('.banner[role="status"]')?.textContent || '' }
    })()`)
    const waitFor = async (count) => {
      let p
      for (let i = 0; i < 40; i++) { p = await panes(); if (p.slots.length === count) break; await sleep(150) }
      // terminals refit a moment after their pane changes size, later on a busy machine: wait for that (up to 3 s), so
      // a pane caught mid-resize is not taken for one that never fits
      for (let i = 0; i < 10; i++) { await sleep(300); p = await panes(); if (p.slots.every((s) => s.fits)) break }
      return p
    }
    const tiles = (p, label) => {
      const area = p.slots.reduce((n, s) => n + (s.right - s.left) * (s.bottom - s.top), 0)
      assert.ok(Math.abs(area - p.area.width * p.area.height) < p.area.width * 2, `${label}: the panes fill the tab`)
      for (const [i, a] of p.slots.entries()) for (const b of p.slots.slice(i + 1)) {
        const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
        assert.equal(overlap, false, `${label}: no two panes overlap`)
      }
      assert.ok(p.slots.every((s) => s.fits), `${label}: each terminal fits its pane`)
    }
    await key('d')
    let split = await waitFor(2)
    tiles(split, 'split right')
    await key('e')
    split = await waitFor(3)
    tiles(split, 'split right, then down')
    assert.equal(split.sashes, 2, 'one divider between each pair')
    const newest = split.slots.find((s) => s.focused)
    assert.ok(newest && newest.top > split.slots.reduce((m, s) => Math.min(m, s.top), Infinity) + 50, 'the new pane opens below and takes the focus')

    // drag the divider between the left pane and the column 120 px to the left
    const leftPane = () => panes().then((p) => p.slots.reduce((a, b) => (a.left <= b.left ? a : b)))
    const before = await leftPane()
    const sash = await evaluate(`(() => { const r = document.querySelector('.tab-panes:not([hidden]) .sash.row').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 4 } })()`)
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sash.x, y: sash.y, button: 'left', clickCount: 1 })
    for (const step of [40, 80, 120]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sash.x - step, y: sash.y, button: 'left' })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sash.x - 120, y: sash.y, button: 'left', clickCount: 1 })
    await sleep(300)
    const after = await leftPane()
    assert.ok(Math.abs((before.right - after.right) - 120) < 4, `dragging the divider resizes the panes (${before.right} → ${after.right})`)
    tiles(await panes(), 'after dragging')

    // a split that would leave a pane too small is refused, with a note
    await send('Emulation.setDeviceMetricsOverride', { width: 760, height: 420, deviceScaleFactor: 1, mobile: false })
    await sleep(400)
    for (let i = 0; i < 3; i++) await key('e')
    const crowded = await waitFor(3)
    assert.match(crowded.notice, /Not enough room/, 'a split with no room says so')
    assert.ok(crowded.slots.length <= 4, 'and opens nothing it has no room for')
    tiles(crowded, 'small window')

    // closing a pane gives its space to its neighbours
    const count = crowded.slots.length
    await evaluate(`document.querySelector('.tab-panes:not([hidden]) .pane.focused [aria-label="Close pane"]').click()`)
    const closed = await waitFor(count - 1)
    assert.equal(closed.slots.length, count - 1, 'the pane closed')
    tiles(closed, 'after closing a pane')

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
