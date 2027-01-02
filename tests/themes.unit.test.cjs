// Full themes (RFC 0004): each defines every colour name, reads well, and tells Electron the right variant.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { LOOKS, lookFor, terminalTheme } = require('../src/theme.ts')
const { LOOK_VARIANTS, themeSource } = require('../electron/lib/looks.cjs')

const css = fs.readFileSync(path.join(__dirname, '../src/App.css'), 'utf8')

// the custom properties set in the first rule whose selector list is exactly `selector`
function block(selector) {
  const start = css.indexOf(`${selector} {`)
  assert.ok(start !== -1, `${selector} is in App.css`)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
}
const base = block('.app,\n.web')

function luminance(hex) {
  const [r, g, b] = hex.match(/^#(..)(..)(..)$/).slice(1).map((h) => {
    const c = parseInt(h, 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

test('every full theme defines every colour name of the window', () => {
  const names = Object.keys(base).filter((n) => n !== 'mono')
  for (const look of LOOKS) {
    const own = block(`.app.look-${look.id}`)
    for (const name of names) assert.ok(name in own, `${look.id} defines --${name}`)
  }
})

test('text and quieter text read well on every full theme (WCAG AA, 4.5:1)', () => {
  for (const look of LOOKS) {
    const own = block(`.app.look-${look.id}`)
    for (const ground of ['canvas', 'surface', 'surface-2', 'terminal']) {
      for (const ink of ['text', 'muted']) {
        const ratio = contrast(own[ink], own[ground])
        assert.ok(ratio >= 4.5, `${look.id}: --${ink} on --${ground} is ${ratio.toFixed(2)}:1`)
      }
    }
    const terminal = look.terminal
    assert.ok(contrast(terminal.foreground, terminal.background) >= 4.5, `${look.id}: terminal text`)
    assert.equal(own.terminal.toLowerCase(), terminal.background.toLowerCase(), `${look.id}: the window and the terminal share one background`)
  }
})

test('text, quieter text and warnings read well on the light and the dark theme too', () => {
  for (const [name, own] of [['light', base], ['dark', { ...base, ...block('.app.dark,\n.web.dark') }]]) {
    for (const ground of ['canvas', 'surface', 'surface-2', 'terminal']) {
      for (const ink of ['text', 'muted', 'warning']) {
        const ratio = contrast(own[ink], own[ground])
        assert.ok(ratio >= 4.5, `${name}: --${ink} on --${ground} is ${ratio.toFixed(2)}:1`)
      }
    }
  }
})

test('full theme terminal palettes have all sixteen colours, and look:<id> picks them', () => {
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
  for (const look of LOOKS) {
    for (const n of names) {
      assert.match(look.terminal[n], /^#[0-9a-f]{6}$/i, `${look.id} ${n}`)
      assert.match(look.terminal[`bright${n[0].toUpperCase()}${n.slice(1)}`], /^#[0-9a-f]{6}$/i, `${look.id} bright ${n}`)
    }
    assert.equal(terminalTheme(`look:${look.id}`, !look.dark), look.terminal, 'a full theme has one version')
    assert.equal(lookFor(look.id), look)
  }
  assert.equal(lookFor('dark'), undefined)
})

test('Electron gets the variant of each full theme', () => {
  assert.deepEqual(LOOK_VARIANTS, Object.fromEntries(LOOKS.map((l) => [l.id, l.dark ? 'dark' : 'light'])))
  assert.equal(themeSource('system'), 'system')
  assert.equal(themeSource('dark'), 'dark')
  assert.equal(themeSource('light'), 'light')
  assert.equal(themeSource('paper'), 'light')
  assert.equal(themeSource('phosphor'), 'dark')
  assert.equal(themeSource('something-else'), 'system')
})

// The themed prompt (RFC 0004): reverse video puts a palette colour behind text in the theme's background.
test('the themed prompt reads well on every full theme, and only an integrated shell gets it', () => {
  for (const look of LOOKS) {
    const t = look.terminal
    for (const name of ['blue', 'green', 'red']) {
      const ratio = contrast(t[name], t.background)
      assert.ok(ratio >= 4.5, `${look.id}: prompt block or mark in ${name} is ${ratio.toFixed(2)}:1`)
    }
  }
  const { shellLaunch } = require('../electron/host/session.cjs')
  const { hostConfig, DEFAULTS } = require('../electron/lib/settings.cjs')
  assert.equal(DEFAULTS.terminal.prompt, 'shell')
  assert.equal(hostConfig(DEFAULTS).prompt, 'shell')
  assert.equal(hostConfig({ ...DEFAULTS, terminal: { ...DEFAULTS.terminal, prompt: 'themed' } }).prompt, 'themed')
  assert.equal(shellLaunch('/bin/bash', { integration: true, prompt: 'themed' }).env.ELOTERM_PROMPT, 'themed')
  assert.equal(shellLaunch('/bin/bash', { integration: true, prompt: 'shell' }).env.ELOTERM_PROMPT, undefined)
  assert.equal(shellLaunch('/bin/bash', { integration: false, prompt: 'themed' }).env.ELOTERM_PROMPT, undefined, 'no integration, no themed prompt')
  assert.equal(shellLaunch('/usr/bin/zsh', { integration: true, prompt: 'themed' }).env.ELOTERM_PROMPT, 'themed')
})

test('bash draws the themed prompt and shows a branch name as text, never as code', { skip: !fs.existsSync('/bin/bash') }, () => {
  const { execFileSync } = require('node:child_process')
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'eloterm-prompt-'))
  try {
    execFileSync('git', ['init', '-q', '-b', 'x$(id>PWNED)'], { cwd: dir })
    const script = path.join(__dirname, '../electron/shell-integration/eloterm.bash')
    const out = execFileSync('bash', ['--norc', '-c', `__eloterm_rc_loaded=1; source '${script}'; __eloterm_code=1; __eloterm_prompt; printf '%s' "\${PS1@P}"`],
      { cwd: dir, env: { ...process.env, ELOTERM_PROMPT: 'themed', HOME: dir } }).toString()
    assert.match(out, /\x1b\[0;7;34m/, 'a block for the folder')
    assert.match(out, /x\$\(id>PWNED\)/, 'the branch, as text')
    assert.match(out, /\x1b\[31m❯/, 'a red mark after a failed command')
    assert.equal(fs.existsSync(path.join(dir, 'PWNED')), false, 'the branch name never ran')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
