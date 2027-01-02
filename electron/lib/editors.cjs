// The editors Eloterm can open a file in, at a line (RFC 0003). An editor is started directly with its own arguments,
// never through a shell, so nothing in a file name can run.
const fs = require('node:fs')
const path = require('node:path')

const vscode = (file, line, column) => ['--goto', line ? `${file}:${line}${column ? `:${column}` : ''}` : file]
const colon = (file, line, column) => [line ? `${file}:${line}${column ? `:${column}` : ''}` : file]
const jetbrains = (file, line, column) => [...(line ? ['--line', String(line)] : []), ...(line && column ? ['--column', String(column)] : []), file]
const plus = (file, line) => [...(line ? [`+${line}`] : []), file]

const EDITORS = [
  { id: 'code', name: 'VS Code', bins: ['code'], app: 'Visual Studio Code.app/Contents/Resources/app/bin/code', args: vscode },
  { id: 'cursor', name: 'Cursor', bins: ['cursor'], app: 'Cursor.app/Contents/Resources/app/bin/cursor', args: vscode },
  { id: 'windsurf', name: 'Windsurf', bins: ['windsurf'], app: 'Windsurf.app/Contents/Resources/app/bin/windsurf', args: vscode },
  { id: 'codium', name: 'VSCodium', bins: ['codium', 'vscodium'], app: 'VSCodium.app/Contents/Resources/app/bin/codium', args: vscode },
  { id: 'zed', name: 'Zed', bins: ['zed', 'zeditor'], app: 'Zed.app/Contents/MacOS/cli', args: colon },
  { id: 'subl', name: 'Sublime Text', bins: ['subl'], app: 'Sublime Text.app/Contents/SharedSupport/bin/subl', args: colon },
  { id: 'idea', name: 'IntelliJ IDEA', bins: ['idea'], app: 'IntelliJ IDEA.app/Contents/MacOS/idea', args: jetbrains },
  { id: 'webstorm', name: 'WebStorm', bins: ['webstorm'], app: 'WebStorm.app/Contents/MacOS/webstorm', args: jetbrains },
  { id: 'pycharm', name: 'PyCharm', bins: ['pycharm'], app: 'PyCharm.app/Contents/MacOS/pycharm', args: jetbrains },
  { id: 'kate', name: 'Kate', bins: ['kate'], args: (file, line, column) => [...(line ? ['--line', String(line)] : []), ...(line && column ? ['--column', String(column)] : []), file] },
]
// editors that run inside a terminal: they open in a tab of their own
const TERMINAL = ['nvim', 'vim', 'vi', 'nano', 'micro', 'hx', 'emacs', 'kak']

function which(name, env = process.env, platform = process.platform) {
  const names = platform === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name]
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue
    for (const n of names) {
      const file = path.join(dir, n)
      try {
        fs.accessSync(file, fs.constants.X_OK)
        if (fs.statSync(file).isFile()) return file
      } catch {
        // not here
      }
    }
  }
  return null
}

function locate(editor, env, platform) {
  for (const bin of editor.bins) {
    const file = which(bin, env, platform)
    if (file) return file
  }
  if (platform === 'darwin' && editor.app && fs.existsSync(`/Applications/${editor.app}`)) return `/Applications/${editor.app}`
  return null
}

// The editors on this machine, in the order "Automatic" tries them.
function available(env = process.env, platform = process.platform) {
  return EDITORS.map((e) => ({ id: e.id, name: e.name, file: locate(e, env, platform) })).filter((e) => e.file)
}

// The person's editor for the terminal: $VISUAL or $EDITOR when it is a program of its own, else the first one found.
function terminalEditor(env = process.env, platform = process.platform) {
  for (const value of [env.VISUAL, env.EDITOR]) {
    const name = String(value || '').trim().split(/\s+/)[0]
    if (TERMINAL.includes(path.basename(name))) {
      const file = path.isAbsolute(name) ? name : which(name, env, platform)
      if (file) return file
    }
  }
  for (const name of TERMINAL) {
    const file = which(name, env, platform)
    if (file) return file
  }
  return null
}

// How to open a file: { file, args, terminal, name }, or null when no editor was found.
function command(choice, target, { env = process.env, platform = process.platform } = {}) {
  const line = Number.isInteger(target.line) && target.line > 0 ? target.line : null
  const column = Number.isInteger(target.column) && target.column > 0 ? target.column : null
  const found = choice === 'terminal' ? null : available(env, platform).find((e) => choice === 'auto' || e.id === choice)
  if (found) {
    const editor = EDITORS.find((e) => e.id === found.id)
    return { file: found.file, args: editor.args(target.path, line, column), terminal: false, name: editor.name }
  }
  if (choice !== 'auto' && choice !== 'terminal') return null
  const file = terminalEditor(env, platform)
  if (!file) return null
  const name = path.basename(file)
  return { file, args: name === 'micro' || name === 'hx' ? colon(target.path, line, column) : plus(target.path, line), terminal: true, name }
}

module.exports = { EDITORS, available, command, terminalEditor }
