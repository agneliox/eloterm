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
