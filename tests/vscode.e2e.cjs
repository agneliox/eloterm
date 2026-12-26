// Eloterm for VS Code in a real VS Code (RFC 0012): starts an installed VS Code (ELOTERM_TEST_VSCODE, or the usual
// install places) as a separate instance, with its own profile, extensions and Eloterm folders, all temporary, loads
// apps/vscode (build it first: npm run vscode:build) and runs tests/vscode.e2e.suite.cjs inside it. The person's own
// VS Code, settings and history are not touched. Needs a display; skipped without VS Code or a display.
// Run: npm run test:vscode
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const candidates = [process.env.ELOTERM_TEST_VSCODE, '/usr/share/code/code', '/usr/share/code-insiders/code-insiders', '/Applications/Visual Studio Code.app/Contents/MacOS/Electron'].filter(Boolean)
const program = candidates.find((file) => fs.existsSync(file))
const extension = path.join(__dirname, '..', 'apps', 'vscode')

async function main() {
  if (!program) return console.log('skipped: no VS Code found (set ELOTERM_TEST_VSCODE to its program)')
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return console.log('skipped: no display')
  if (!fs.existsSync(path.join(extension, 'dist', 'extension.js'))) throw new Error('Build the extension first: npm run vscode:build')
  const { runTests } = require('@vscode/test-electron')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eloterm-vscode-e2e-'))
  const dir = (name) => {
    const full = path.join(root, name)
    fs.mkdirSync(full, { recursive: true })
    return full
  }
  const result = path.join(root, 'result.json')
  let failed = false
  try {
    await runTests({
      vscodeExecutablePath: program,
      extensionDevelopmentPath: extension,
      extensionTestsPath: path.join(__dirname, 'vscode.e2e.suite.cjs'),
      launchArgs: [dir('workspace'), '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', dir('user'), '--extensions-dir', dir('extensions'), ...(process.env.DISPLAY ? ['--ozone-platform=x11'] : [])],
      extensionTestsEnv: { ELOTERM_CONFIG_DIR: dir('config'), ELOTERM_DATA_DIR: dir('data'), ELOTERM_RUNTIME_DIR: dir('run'), ELOTERM_KEYCHAIN: 'memory', E2E_HOME: dir('home'), E2E_RESULT: result },
    })
  } catch {
    failed = true
  }
  const steps = fs.existsSync(result) ? JSON.parse(fs.readFileSync(result, 'utf8')) : [{ name: 'VS Code did not run the tests', ok: false, detail: '' }]
  for (const s of steps) console.log(`${s.ok ? 'ok' : 'FAILED'} - ${s.name}${s.detail ? `: ${s.detail}` : ''}`)
  fs.rmSync(root, { recursive: true, force: true })
  if (failed || steps.some((s) => !s.ok)) process.exitCode = 1
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
