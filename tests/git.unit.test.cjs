// Version control (RFC 0007): status parsing on a real repository, safe command building, and the GitHub
// pull-request and device sign-in flows against a local fake of GitHub's API.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { execFileSync } = require('node:child_process')
const gitFeature = require('../electron/features/git.cjs')

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'eloterm-git-'))
const run = (...args) => execFileSync('git', ['-C', repo, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } }).toString()

test.before(() => {
  run('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n')
  fs.writeFileSync(path.join(repo, 'b c.txt'), 'two\n')
  run('add', '.')
  run('commit', '-q', '-m', 'first')
  run('remote', 'add', 'origin', 'git@github.com:octo/demo.git')
})

test('status reads branch, staged, changed and untracked files (names with spaces too)', async () => {
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\nmore\n')
  fs.writeFileSync(path.join(repo, 'new file.md'), 'x\n')
  fs.writeFileSync(path.join(repo, 'b c.txt'), 'changed\n')
  run('add', 'b c.txt')
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true })
  const state = await gitFeature.status(path.join(repo, 'sub'))
  assert.equal(state.repo, true)
  assert.equal(state.branch, 'main')
  const byPath = Object.fromEntries(state.files.map((f) => [f.path, f]))
  assert.equal(byPath['a.txt'].staged, false)
  assert.equal(byPath['a.txt'].worktree, 'M')
  assert.equal(byPath['b c.txt'].staged, true)
  assert.equal(byPath['new file.md'].untracked, true)
})

test('diff shows tracked and untracked changes', async () => {
  assert.match(await gitFeature.diff(repo, 'a.txt', false), /\+more/)
  assert.match(await gitFeature.diff(repo, 'b c.txt', true), /\+changed/)
  assert.match(await gitFeature.diff(repo, 'new file.md', false), /\+x/)
})

test('a folder outside a repository is reported as such', async () => {
  assert.deepEqual(await gitFeature.status(os.tmpdir()), { repo: false })
})

test('action commands quote names and messages so they cannot run anything else', () => {
  assert.equal(gitFeature.actionCommand('stage', { file: "it's; rm -rf ~" }), "git add -- ':/it'\\''s; rm -rf ~'")
  assert.equal(gitFeature.actionCommand('commit', { message: 'Fix $(whoami) `x`' }), "git commit -m 'Fix $(whoami) `x`'")
  assert.equal(gitFeature.actionCommand('push', {}, { branch: 'feat', upstream: null }), "git push -u origin 'feat'")
  assert.equal(gitFeature.actionCommand('push', {}, { branch: 'feat', upstream: 'origin/feat' }), 'git push')
  assert.throws(() => gitFeature.actionCommand('commit', { message: ' ' }))
  assert.throws(() => gitFeature.actionCommand('reset-hard', {}))
})

test('remote URLs are recognised', () => {
  assert.deepEqual(gitFeature.parseRemote('git@github.com:octo/demo.git'), { host: 'github.com', path: 'octo/demo', kind: 'github' })
  assert.deepEqual(gitFeature.parseRemote('https://gitlab.com/group/sub/proj.git'), { host: 'gitlab.com', path: 'group/sub/proj', kind: 'gitlab' })
  assert.equal(gitFeature.parseRemote('https://example.com/x/y').kind, null)
})

test('pull request, reviews and checks come from GitHub; creating one posts the branch', async () => {
  const created = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json')
      assert.equal(req.headers.authorization, 'Bearer tok')
      if (req.method === 'POST' && req.url === '/repos/octo/demo/pulls') {
        created.push(JSON.parse(body))
        res.end(JSON.stringify({ number: 7 }))
      } else if (req.url.startsWith('/repos/octo/demo/pulls?')) {
        res.end(JSON.stringify(created.length ? [{ number: 7, title: 'Add more', state: 'open', html_url: 'https://github.com/octo/demo/pull/7', head: { sha: 'abc' } }] : []))
      } else if (req.url === '/repos/octo/demo/pulls/7/reviews') {
        res.end(JSON.stringify([{ user: { login: 'a' }, state: 'CHANGES_REQUESTED' }, { user: { login: 'a' }, state: 'APPROVED' }, { user: { login: 'b' }, state: 'COMMENTED' }]))
      } else if (req.url === '/repos/octo/demo/commits/abc/check-runs') {
        res.end(JSON.stringify({ check_runs: [{ status: 'completed', conclusion: 'success' }, { status: 'in_progress', conclusion: null }] }))
      } else {
        res.statusCode = 404
        res.end('{"message":"not found"}')
      }
    })
  })
  await new Promise((r) => server.listen(0, r))
  process.env.ELOTERM_GITHUB_API = `http://127.0.0.1:${server.address().port}`
  const settings = { git: { codeHost: { github: { clientId: '' }, gitlab: { clientId: '', baseUrl: '' } } } }
  const getToken = async () => 'tok'
  assert.deepEqual(await gitFeature.pullRequest(repo, settings, getToken), { host: 'github', connected: true })
  const pr = await gitFeature.createPullRequest(repo, { title: 'Add more', body: 'b', base: 'main' }, settings, getToken)
  assert.deepEqual(created[0], { title: 'Add more', body: 'b', head: 'main', base: 'main' })
  assert.equal(pr.number, 7)
  assert.deepEqual(pr.reviews, { approved: 1, changesRequested: 0 })
  assert.deepEqual(pr.checks, { total: 2, passed: 1, failed: 0, pending: 1 })
  server.close()
  // without a token: canConnect tells the panel whether an OAuth app is set up (RFC 0007)
  delete process.env.ELOTERM_GITHUB_CLIENT_ID
  assert.deepEqual(await gitFeature.pullRequest(repo, settings, async () => null), { host: 'github', connected: false, canConnect: false })
  const withApp = { git: { codeHost: { ...settings.git.codeHost, github: { clientId: 'Iv1.test' } } } }
  assert.deepEqual(await gitFeature.pullRequest(repo, withApp, async () => null), { host: 'github', connected: false, canConnect: true })
})

test('device sign-in polls until the person approves, then returns the token', async () => {
  let polls = 0
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const form = new URLSearchParams(body)
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/login/device/code') {
        assert.equal(form.get('client_id'), 'client-1')
        res.end(JSON.stringify({ device_code: 'dev', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 1, expires_in: 60 }))
      } else {
        polls += 1
        res.end(JSON.stringify(polls < 2 ? { error: 'authorization_pending' } : { access_token: 'gho_token' }))
      }
    })
  })
  await new Promise((r) => server.listen(0, r))
  process.env.ELOTERM_GITHUB_OAUTH = `http://127.0.0.1:${server.address().port}`
  const codes = []
  const token = await gitFeature.deviceSignIn('github', { git: { codeHost: { github: { clientId: 'client-1' } } } }, (info) => codes.push(info), { sleep: async () => {} })
  assert.equal(token, 'gho_token')
  assert.equal(codes[0].userCode, 'ABCD-1234')
  await assert.rejects(gitFeature.deviceSignIn('github', { git: { codeHost: { github: { clientId: '' } } } }, () => {}), /client ID/)
  server.close()
})

test('merge conflicts: the operation, the blocks, keeping a side, and the commands to finish', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eloterm-conflict-'))
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { env, stdio: ['ignore', 'pipe', 'ignore'] }).toString()
  g('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'app.txt'), 'top\ncolour = blue\n1\n2\n3\n4\n5\nsize = 1\nend\n')
  g('add', '.')
  g('commit', '-q', '-m', 'base')
  g('switch', '-q', '-c', 'feature')
  fs.writeFileSync(path.join(dir, 'app.txt'), 'top\ncolour = green\n1\n2\n3\n4\n5\nsize = 2\nend\n')
  g('commit', '-q', '-am', 'feature')
  g('switch', '-q', 'main')
  fs.writeFileSync(path.join(dir, 'app.txt'), 'top\ncolour = red\n1\n2\n3\n4\n5\nsize = 3\nend\n')
  g('commit', '-q', '-am', 'main')
  assert.throws(() => g('merge', 'feature'))

  const state = await gitFeature.status(dir)
  assert.equal(state.operation, 'merge')
  assert.equal(state.incoming, 'feature')
  const file = state.files.find((f) => f.path === 'app.txt')
  assert.equal(file.conflict, true)
  assert.equal(file.staged, false, 'a conflicted file is not listed as staged')

  const found = await gitFeature.conflicts(dir, 'app.txt')
  assert.equal(found.blocks.length, 2)
  assert.equal(found.blocks[0].ours, 'colour = red')
  assert.equal(found.blocks[0].theirs, 'colour = green')
  assert.equal(found.blocks[0].oursLabel, 'HEAD')
  assert.equal(found.blocks[0].theirsLabel, 'feature')

  const afterFirst = await gitFeature.resolveBlock(dir, 'app.txt', found.blocks[0].id, 'theirs')
  assert.equal(afterFirst.blocks.length, 1)
  await assert.rejects(gitFeature.resolveBlock(dir, 'app.txt', found.blocks[0].id, 'ours'), /changed/, 'a block already resolved cannot be resolved again')
  const done = await gitFeature.resolveBlock(dir, 'app.txt', afterFirst.blocks[0].id, 'both')
  assert.equal(done.blocks.length, 0)
  assert.equal(fs.readFileSync(path.join(dir, 'app.txt'), 'utf8'), 'top\ncolour = green\n1\n2\n3\n4\n5\nsize = 3\nsize = 2\nend\n')

  // a name from the window can never reach outside the repository
  await assert.rejects(gitFeature.conflicts(dir, '../../etc/passwd'), /outside the repository/)

  assert.equal(gitFeature.actionCommand('resolved', { file: 'app.txt' }, state), "git add -- ':/app.txt'")
  assert.equal(gitFeature.actionCommand('take', { file: "it's.txt", side: 'theirs' }, state), "git checkout --theirs -- ':/it'\\''s.txt'")
  assert.equal(gitFeature.actionCommand('continue', {}, state), 'git merge --continue')
  assert.equal(gitFeature.actionCommand('abort', {}, state), 'git merge --abort')
  assert.throws(() => gitFeature.actionCommand('take', { file: 'a', side: 'mine; rm -rf /' }, state), /side/)
  assert.throws(() => gitFeature.actionCommand('continue', {}, { operation: null }), /No merge/)

  // a rebase that stops is seen as a rebase
  g('merge', '--abort')
  assert.throws(() => g('rebase', 'feature'))
  const rebasing = await gitFeature.status(dir)
  assert.equal(rebasing.operation, 'rebase')
  assert.equal(rebasing.incoming, 'feature')
  assert.equal(gitFeature.actionCommand('abort', {}, rebasing), 'git rebase --abort')
  g('rebase', '--abort')
  assert.equal((await gitFeature.status(dir)).operation, null)
})
