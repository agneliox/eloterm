// Two agents at once in one repository, each in its own copy (RFC 0008), in the real window with a stand-in model: both
// wait for the person, both change the same file, one is brought into the person's folder and the other deleted.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDirs } = require('./helpers.cjs')
const { openWindow, skip } = require('./window.cjs')

// one command that writes the goal into a.txt, then done
function fakeModel() {
  const server = require('node:http').createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d })
    req.on('end', () => {
      const messages = JSON.parse(body || '{}').messages ?? []
      const goal = messages.find((m) => m.role === 'user')?.content ?? ''
      const asked = !messages.some((m) => m.role === 'tool')
      const delta = asked
        ? { tool_calls: [{ index: 0, id: 'c0', function: { name: 'run_command', arguments: JSON.stringify({ command: `echo ${goal.split(' ').pop()} > a.txt`, reason: 'To write it.' }) } }] }
        : { content: `Wrote ${goal}.` }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: asked ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`)
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() })))
}

test('two agents in their own copies, compared, one brought over, one deleted', { skip, timeout: 90000 }, async () => {
  const root = tempDirs('worktrees-window')
  const work = path.join(root, 'work')
  const git = (...args) => execFileSync('git', ['-C', work, ...args], { encoding: 'utf8' })
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  git('config', 'user.email', 't@example.com')
  git('config', 'user.name', 'T')
  fs.writeFileSync(path.join(work, 'a.txt'), 'start\n')
  git('add', '-A')
  git('commit', '-qm', 'first')
  const model = await fakeModel()
  const w = await openWindow(root, { settings: { ai: { provider: 'ollama', models: { ollama: 'fake' }, baseUrls: { ollama: model.url } } } })
  try {
    await w.run(`cd ${work}`)
    await w.click(w.button('Assistant'))
    await w.click(w.button('Agent'))
    const option = `[...document.querySelectorAll('.agent-options label')].find((l) => l.textContent.includes('own copy'))`
    const start = async (goal) => {
      await w.click(`document.querySelector('.ai-input textarea')`)
      await w.type(goal)
      await w.click(w.button('Start'))
      await w.waitFor(`document.querySelector('.agent-goal')?.innerText.includes(${JSON.stringify(goal)})`, `the agent ${goal}`)
    }
    await w.waitFor(`Boolean(${option})`, 'the offer of a copy')
    await w.click(`${option}.querySelector('input')`)
    await w.waitFor(`${option}.querySelector('input').checked`, 'the offer ticked')
    await start('write apple')
    await start('write pear')
    await w.waitFor(`document.querySelector('.mode-count')?.innerText === '2'`, 'both agents waiting')
    assert.ok(await w.evaluate(`(() => { const r = document.querySelector('.agent-approval').getBoundingClientRect(), t = document.querySelector('.ai-thread').getBoundingClientRect(); return r.bottom <= t.bottom + 1 && r.top >= t.top - 1 })()`), 'the whole question is in view')
    await w.shot('two-waiting')
    assert.equal(git('status', '--porcelain'), '', 'nothing in the person\'s folder')
    await w.click(`document.querySelector('.agent-approval .primary')`, 'Run for pear')
    await w.waitFor(`document.querySelector('.agent-done')?.innerText === 'Wrote write pear.'`, 'pear done')
    await w.click(`[...document.querySelectorAll('.agent-run')].find((b) => b.innerText.includes('write apple'))`)
    await w.click(`document.querySelector('.agent-approval .primary')`, 'Run for apple')
    await w.waitFor(`document.querySelector('.agent-log .agent-done')?.innerText === 'Wrote write apple.'`, 'apple done')

    const copy = (goal) => `[...document.querySelectorAll('.agent-copy')].find((c) => c.innerText.startsWith(${JSON.stringify(goal)}))`
    for (const goal of ['write apple', 'write pear']) {
      await w.waitFor(`${copy(goal)}?.innerText.includes('1 file changed, +1 −1')`, `what ${goal} changed`)
      await w.click(`${copy(goal)}.querySelector('summary')`)
      await w.waitFor(`${copy(goal)}.querySelector('.diff-view .add')?.innerText === '+${goal.split(' ').pop()}'`, `the diff of ${goal}`)
    }
    await w.evaluate(`document.querySelector('.agent-copies').scrollIntoView()`)
    await w.shot('compare')
    assert.ok(await w.evaluate(`document.querySelector('.assistant-panel').scrollWidth <= document.querySelector('.assistant-panel').clientWidth`), 'nothing wider than the panel')
    await w.click(w.button('Bring into my folder', copy('write pear')))
    await w.waitFor(`${copy('write pear')}.innerText.includes('staged in your folder')`, 'pear brought over')
    assert.equal(git('status', '--porcelain'), 'M  a.txt\n')
    assert.equal(fs.readFileSync(path.join(work, 'a.txt'), 'utf8'), 'pear\n')
    await w.waitFor(`${w.rows}.includes('git merge --squash')`, 'the command in the terminal')
    // the other one cannot overwrite it: git refuses, and the panel says where to look
    await w.click(w.button('Bring into my folder', copy('write apple')))
    await w.waitFor(`${copy('write apple')}.innerText.includes('terminal says why')`, 'the refusal')
    assert.equal(fs.readFileSync(path.join(work, 'a.txt'), 'utf8'), 'pear\n')
    await w.click(w.button('Delete copy', copy('write apple')))
    await w.waitFor(`${copy('write apple')}.innerText.includes('Its changes will be lost.')`, 'the warning')
    await w.evaluate(`window.eloterm.settings.update({ theme: 'light' })`)
    await w.shot('deleting-light')
    await w.click(w.button('Delete it', copy('write apple')))
    await w.waitFor(`!${copy('write apple')}`, 'apple gone')
    assert.equal(git('worktree', 'list').trim().split('\n').length, 2)
    await w.click(w.button('Open Changes', copy('write pear')))
    await w.waitFor(`document.querySelector('.side-panel .panel-heading, .changes-panel')?.innerText.length > 0 && document.body.innerText.includes('a.txt')`, 'the Changes panel')
    assert.deepEqual(w.errors, [])
    if (process.env.KEEP_SHOTS) console.log(root)
  } finally {
    await w.close()
    model.close()
  }
})
