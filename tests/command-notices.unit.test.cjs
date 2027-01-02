// Notices for finished commands (RFC 0003): which commands get one, what it says (secrets masked), when the person is
// already looking at the terminal, and that clicking one opens it. The notification itself is a fake.
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { isLooking, register } = require('../electron/features/command-notices.cjs')
const { commandNotice, noticeSeconds } = require('../electron/lib/command-notice.cjs')
const { DEFAULTS, merge } = require('../electron/lib/settings.cjs')
const { MASK } = require('../electron/lib/secrets.cjs')

const settings = (notifications = {}, workspace = null) => merge(DEFAULTS, { notifications, workspace })
const session = (extra = {}) => ({ id: 's1', name: 'shell 1', private: false, agent: false, ...extra })
const entry = (extra = {}) => ({ command: 'npm run build', recorded: true, durationMs: 125000, exitCode: 0, tabTitle: 'shell 1', ...extra })
const notice = (e = {}, s = {}, n = {}) => commandNotice({ entry: entry(e), session: session(s), seconds: noticeSeconds(settings(n)) })

test('a long command that worked, and one that failed', () => {
  assert.deepEqual(notice(), { title: 'Finished: npm run build', body: 'Took 2 min 5 s in shell 1.' })
  assert.deepEqual(notice({ exitCode: 2, durationMs: 42000 }), { title: 'Failed: npm run build', body: 'Exit code 2 after 42 s in shell 1.' })
  assert.deepEqual(notice({ exitCode: null }), { title: 'Ended: npm run build', body: 'Took 2 min 5 s in shell 1.' })
  assert.match(notice({ durationMs: 3600000 * 2 + 60000 * 5 }).body, /^Took 2 h 5 min /)
  assert.match(notice({ durationMs: 59999 }).body, /^Took 59 s /)
  assert.match(notice({ durationMs: 60000 }).body, /^Took 1 min in /)
})

test('only after the time the person chose', () => {
  assert.equal(notice({ durationMs: 29999 }), null)
  assert.ok(notice({ durationMs: 30000 }))
  assert.ok(notice({ durationMs: 10000 }, {}, { minSeconds: 10 }))
  // a hand-edited settings file falls back to 30 seconds rather than announcing every command
  assert.equal(notice({ durationMs: 5000 }, {}, { minSeconds: 'soon' }), null)
  assert.equal(notice({ durationMs: 5000 }, {}, { minSeconds: -1 }), null)
})

test('never for private tabs, unknown sessions or the built-in agent', () => {
  assert.equal(notice({ recorded: false }, { private: true }), null)
  assert.equal(commandNotice({ entry: entry(), session: undefined, seconds: 30 }), null)
  assert.equal(notice({}, { agent: true }), null)
})

test('secrets are masked before the command is cut, and the text stays on one line', () => {
  const masked = notice({ command: 'deploy --token abcdef123456' }).title
  assert.ok(masked.includes(MASK) && !masked.includes('abcdef'))
  const long = notice({ command: `${'x'.repeat(75)} --password=hunter2hunter2` }).title
  assert.ok(!long.includes('hun') && long.length <= 92 && long.endsWith('…'))
  assert.equal(notice({ command: 'for f in *; do\n  echo $f\x1b\ndone' }).title, 'Finished: for f in *; do echo $f done')
  // a command kept out of history (a leading space) is not named
  assert.equal(notice({ command: null, recorded: false }).title, 'A command finished')
  assert.equal(notice({ command: null, recorded: false, exitCode: 1 }).title, 'A command failed')
})

test('the person is looking only when the window has focus and the tab is the open one', () => {
  const workspace = { activeTab: 'a', tabs: [{ id: 'a', panes: ['s1', 's2'] }, { id: 'b', panes: ['s3'] }] }
  const win = (focused) => ({ isDestroyed: () => false, isFocused: () => focused })
  assert.equal(isLooking('s2', win(true), workspace), true)
  assert.equal(isLooking('s3', win(true), workspace), false)
  assert.equal(isLooking('s2', win(false), workspace), false)
  assert.equal(isLooking('s2', null, workspace), false)
})

function setup({ focused = false, workspace = null, supported = true, commands = true } = {}) {
  const shown = []
  class FakeNotification extends EventEmitter {
    static isSupported() { return supported }
    constructor(options) { super(); this.options = options }
    show() { shown.push(this) }
  }
  const calls = []
  const features = new EventEmitter()
  register({
    settings: { get: () => settings({ commands }, workspace) },
    features,
    getSessions: () => [session()],
    getWindow: () => ({ isDestroyed: () => false, isFocused: () => focused }),
    showWindow: () => calls.push('window'),
    emitHostEvent: (event) => calls.push(event),
    Notification: FakeNotification,
  })
  return { shown, calls, finish: (e) => features.emit('command', { t: 'command', id: 's1', entry: entry(e) }) }
}

test('a finished command shows a notice, and clicking it opens its terminal', () => {
  const t = setup()
  t.finish()
  t.finish({ durationMs: 100 })
  assert.equal(t.shown.length, 1)
  assert.equal(t.shown[0].options.title, 'Finished: npm run build')
  assert.deepEqual(t.calls, [])
  t.shown[0].emit('click')
  assert.deepEqual(t.calls, ['window', { t: 'show-session', id: 's1' }])
})

test('nothing is shown while the person looks at the terminal, when turned off, or where notifications are missing', () => {
  const workspace = { activeTab: 'a', tabs: [{ id: 'a', panes: ['s1'] }] }
  const looking = setup({ focused: true, workspace })
  looking.finish()
  assert.equal(looking.shown.length, 0)
  const off = setup({ commands: false })
  off.finish()
  assert.equal(off.shown.length, 0)
  const none = setup({ supported: false })
  none.finish()
  assert.equal(none.shown.length, 0)
})
