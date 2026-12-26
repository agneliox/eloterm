// The command line's parts that need no host (RFC 0013): SSH-style escapes, arguments, and where the device token goes
// when there is no keychain.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDirs } = require('./helpers.cjs')

tempDirs('cli-unit')
process.env.ELOTERM_KEYCHAIN = 'memory'

const { EscapeReader } = require('../cli/escape.cjs')
const { parseArgs, tokenStore } = require('../cli/eloterm.cjs')
const { qrText } = require('../cli/qr-text.cjs')
const { isCommandLine } = require('../cli/commands.cjs')
const paths = require('../electron/lib/paths.cjs')

const feed = (reader, text) => reader.feed(text)

test('escapes: ~. detaches only at the start of a line, ~~ types one ~, other keys pass through', () => {
  const r = new EscapeReader()
  assert.deepEqual(feed(r, '~.'), [{ type: 'detach' }]) // the first key of a session counts as a line start
  const r2 = new EscapeReader()
  assert.deepEqual(feed(r2, 'ls ~.'), [{ type: 'data', data: 'ls ~.' }])
  assert.deepEqual(feed(r2, '\r~.'), [{ type: 'data', data: '\r' }, { type: 'detach' }])
  const r3 = new EscapeReader()
  assert.deepEqual(feed(r3, '~~/x'), [{ type: 'data', data: '~/x' }])
  assert.deepEqual(feed(r3, '\r~/'), [{ type: 'data', data: '\r~/' }])
  // split across reads, as keys arrive one at a time
  const r4 = new EscapeReader()
  assert.deepEqual(feed(r4, 'a\r'), [{ type: 'data', data: 'a\r' }])
  assert.deepEqual(feed(r4, '~'), [])
  assert.deepEqual(feed(r4, '?'), [{ type: 'help' }])
  assert.deepEqual(feed(r4, '~d'), [{ type: 'devices' }]) // still at a line start after an escape
  assert.deepEqual(feed(r4, 'x~.'), [{ type: 'data', data: 'x~.' }])
})

test('arguments: commands, values and switches', () => {
  assert.deepEqual(parseArgs(['new', '--name', 'build', '--cwd=/tmp', '--private']), { positional: ['new'], flags: { name: 'build', cwd: '/tmp', private: true } })
  assert.deepEqual(parseArgs(['host', 'stop', '-y']), { positional: ['host', 'stop'], flags: { yes: true } })
  assert.throws(() => parseArgs(['new', '--name']), /needs a value/)
})

test('the window or the command line: commands and --version/--help go to the command line, nothing else does', () => {
  for (const args of [['login'], ['share', '--private'], ['--version'], ['--help'], ['-h'], ['help']]) assert.equal(isCommandLine(args), true, args.join(' '))
  for (const args of [[], ['--ozone-platform=x11'], ['--no-sandbox', '.'], ['notacommand']]) assert.equal(isCommandLine(args), false, args.join(' '))
})

test('the token: the keychain first; a file only on request; otherwise the host keeps it in memory', async () => {
  const said = []
  const memory = { token: null, request: async (m) => (m.t === 'token:get' ? memory.token : (memory.token = m.token, true)) }
  const store = tokenStore({ host: () => memory, storeInFile: true, say: (t) => said.push(t) })
  await store.setSecret('account.token', 'orb_file')
  const file = path.join(paths.dataDir(), 'account-token')
  assert.equal(fs.readFileSync(file, 'utf8'), 'orb_file')
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.match(said[0], /readable only by you/)
  assert.equal(await store.getSecret('account.token'), 'orb_file')
  await store.deleteSecret('account.token')
  assert.equal(fs.existsSync(file), false)
  assert.equal(await store.getSecret('account.token'), null)
  // the host's memory answers when nothing else has it
  memory.token = 'orb_memory'
  assert.equal(await store.getSecret('account.token'), 'orb_memory')
})

test('the QR code is drawn with text, two module rows per line', () => {
  const lines = qrText('https://example.test/web/#pair=a.b.c.d').split('\n')
  assert.ok(lines.length > 10)
  assert.ok(lines.every((l) => l.startsWith('\x1b[47;30m') && l.endsWith('\x1b[0m')))
})
