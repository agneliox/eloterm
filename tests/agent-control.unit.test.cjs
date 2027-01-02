// Following and answering agents from another device (RFC 0008, RFC 0009): what a device sees and may do, a question
// answered once wherever it comes from, diffs only of files git lists as changed, and what the phone is told.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDirs } = require('./helpers.cjs')

const root = tempDirs('agent-control')
const { Agent } = require('../electron/ai/agent.cjs')
const { AgentControl } = require('../electron/features/agent-control.cjs')

const settle = () => new Promise((r) => setTimeout(r, 20))

function setup() {
  const told = []
  const agents = new Map()
  const host = { request: async (m) => { told.push(m); return true } }
  const control = new AgentControl({ host, agents })
  const agent = new Agent({
    goal: 'Fix the tests', cwd: root, host, mcp: {}, skills: {}, system: '',
    settings: { get: () => ({ ai: { approvalMode: 'ask' } }) },
    send: (event) => control.onEvent(agent, event),
  })
  agents.set(agent.id, agent)
  return { told, control, agent, sent: (t) => told.filter((m) => m.t === t) }
}

test('a question is seen, allowed once from a phone, and cannot be answered twice', async () => {
  const t = setup()
  const answer = t.agent.approve('command', 'curl -H "Authorization: Bearer abcdefghijklmnop123456" https://x.test', 'To check.')
  const [seen] = await t.control.handle({ t: 'control:list' }, 'iPhone')
  assert.equal(seen.status, 'waiting')
  const notice = t.sent('control:notice')[0].notice
  assert.equal(notice.title, 'An agent needs you')
  assert.equal(notice.keep, true)
  assert.ok(!notice.body.includes('abcdefghijklmnop'), 'secrets are masked on the lock screen')
  const decide = (decision) => t.control.handle({ t: 'control:decide', agentId: t.agent.id, approvalId: seen.approval.approvalId, decision }, 'iPhone')
  await assert.rejects(decide('always'), /allow a step or skip it/)
  await decide('run')
  assert.equal(await answer, 'run')
  await assert.rejects(decide('skip'), /already answered/)
  assert.equal(t.sent('control:cancel')[0].key, seen.approval.approvalId)
  assert.equal(t.agent.describe().steps.at(-1).text, 'Allowed from iPhone')
})

test('stopping from a phone skips what was asked and sends no "finished" notice', async () => {
  const t = setup()
  const answer = t.agent.approve('command', 'make', '')
  await t.control.handle({ t: 'control:stop', agentId: t.agent.id }, 'iPhone')
  assert.equal(await answer, 'skip')
  const [seen] = await t.control.handle({ t: 'control:list' }, 'iPhone')
  assert.deepEqual([seen.status, seen.summary, seen.approval], ['done', 'Stopped by you, from iPhone.', null])
  assert.deepEqual(t.sent('control:notice').map((m) => m.notice.title), ['An agent needs you'])
  const other = setup()
  other.agent.finish('All pass.')
  await settle()
  assert.equal(other.sent('control:notice')[0].notice.title, 'An agent finished')
})

test('changes: only files git lists there, never another path', async () => {
  const t = setup()
  const repo = path.join(root, 'repo')
  fs.mkdirSync(repo)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: repo })
  git('init', '-q')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n')
  git('add', '.')
  git('commit', '-qm', 'one')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n')
  fs.writeFileSync(path.join(repo, 'new.txt'), 'new\n')
  fs.writeFileSync(path.join(root, 'secret'), 'hunter2\n')
  t.agent.cwd = repo
  const ask = (request) => t.control.handle({ agentId: t.agent.id, ...request }, 'iPhone')
  assert.deepEqual((await ask({ t: 'control:changes' })).files.map((f) => f.path).sort(), ['a.txt', 'new.txt'])
  assert.match((await ask({ t: 'control:diff', file: 'a.txt' })).text, /\+two/)
  assert.match((await ask({ t: 'control:diff', file: 'new.txt' })).text, /\+new/)
  for (const file of ['../secret', path.join(root, 'secret'), '/etc/passwd', undefined]) await assert.rejects(ask({ t: 'control:diff', file }), /no changes now/)
  await assert.rejects(ask({ t: 'control:start', goal: 'x' }), /Not allowed/)
  await assert.rejects(t.control.handle({ t: 'control:stop', agentId: 'nope' }, 'iPhone'), /no longer there/)
})
