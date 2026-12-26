// VS Code colour themes in Eloterm (RFC 0011, RFC 0004): a theme's terminal colours become a terminal colour scheme,
// and its interface colours are mapped onto Eloterm's colour names, so components keep using the names only.
const fs = require('node:fs')
const path = require('node:path')

// JSON with comments and trailing commas, as theme files are written.
function parseJsonc(text) {
  let out = ''
  let i = 0
  let inString = false
  while (i < text.length) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (ch === '\\') {
        out += text[i + 1] ?? ''
        i += 2
        continue
      }
      if (ch === '"') inString = false
      i += 1
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      i += 1
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
    } else if (ch === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2)
      i = i < 0 ? text.length : i + 2
    } else {
      out += ch
      i += 1
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

const ANSI = ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White']

// Eloterm's colour names (src/App.css) and the theme keys that fill them, first found wins.
const INTERFACE = {
  canvas: ['sideBar.background', 'activityBar.background', 'editor.background'],
  surface: ['editorWidget.background', 'sideBar.background', 'editor.background'],
  'surface-2': ['input.background', 'dropdown.background', 'editorWidget.background'],
  terminal: ['terminal.background', 'panel.background', 'editor.background'],
  text: ['foreground', 'editor.foreground', 'terminal.foreground'],
  muted: ['descriptionForeground', 'disabledForeground', 'editorLineNumber.foreground'],
  line: ['panel.border', 'editorGroup.border', 'sideBar.border', 'widget.border'],
  'line-strong': ['contrastBorder', 'focusBorder', 'input.border'],
  accent: ['button.background', 'focusBorder', 'terminalCursor.foreground', 'textLink.foreground'],
  'accent-soft': ['list.activeSelectionBackground', 'editor.selectionBackground', 'terminal.selectionBackground'],
  warning: ['editorWarning.foreground', 'list.warningForeground', 'terminal.ansiYellow'],
  danger: ['editorError.foreground', 'errorForeground', 'terminal.ansiRed'],
}

const COLOUR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const colour = (value) => (typeof value === 'string' && COLOUR.test(value.trim()) ? value.trim() : null)

// Reads a theme file and the files it includes (VS Code's `include`), the later ones winning, inside the extension.
function loadColours(file, root, depth = 0) {
  if (depth > 5) throw new Error('The theme includes itself.')
  const resolved = path.resolve(file)
  if (!resolved.startsWith(path.resolve(root) + path.sep)) throw new Error('The theme points outside its extension.')
  const theme = parseJsonc(fs.readFileSync(resolved, 'utf8'))
  const base = theme.include ? loadColours(path.join(path.dirname(resolved), theme.include), root, depth + 1) : {}
  return { ...base, ...(theme.colors || {}) }
}

// One contributed theme: { id, label, dark, terminal (xterm.js theme), interface (colour name -> value) }.
function convertTheme(contributed, extensionDir, extensionId) {
  const colours = loadColours(path.join(extensionDir, contributed.path), extensionDir)
  const dark = contributed.uiTheme !== 'vs' && contributed.uiTheme !== 'hc-light'
  const pick = (keys) => keys.map((k) => colour(colours[k])).find(Boolean) ?? null
  const terminal = {}
  const bg = pick(['terminal.background', 'panel.background', 'editor.background'])
  const fg = pick(['terminal.foreground', 'foreground', 'editor.foreground'])
  if (bg) terminal.background = bg
  if (fg) terminal.foreground = fg
  const cursor = pick(['terminalCursor.foreground', 'editorCursor.foreground'])
  if (cursor) terminal.cursor = cursor
  if (bg) terminal.cursorAccent = pick(['terminalCursor.background']) ?? bg
  const selection = pick(['terminal.selectionBackground', 'editor.selectionBackground'])
  if (selection) terminal.selectionBackground = selection
  for (const name of ANSI) {
    const normal = colour(colours[`terminal.ansi${name}`])
    const bright = colour(colours[`terminal.ansiBright${name}`])
    if (normal) terminal[name.toLowerCase()] = normal
    if (bright) terminal[`bright${name}`] = bright
  }
  const ui = {}
  for (const [name, keys] of Object.entries(INTERFACE)) {
    const value = pick(keys)
    if (value) ui[name] = value
  }
  const label = String(contributed.label || contributed.id || path.basename(contributed.path, '.json'))
  return { id: `ext:${extensionId}/${contributed.id || label}`, label, dark, terminal, interface: ui }
}

module.exports = { parseJsonc, convertTheme, loadColours, INTERFACE }
