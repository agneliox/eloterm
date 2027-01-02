// Version control (RFC 0007). Phase 1: local git state read with the machine's own `git`, and actions
// run visibly in the person's terminal. Phase 2: GitHub and GitLab pull requests and checks, with access
// asked for separately (device sign-in) and the token kept in the keychain (RFC 0010).
const { execFile } = require('node:child_process')

function git(cwd, args, { allowFail = false, env = {}, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', cwd, ...args], { maxBuffer: 16 * 1024 * 1024, timeout, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...env } }, (error, stdout, stderr) => {
      if (error && !allowFail) reject(new Error(stderr.trim() || error.message))
      else resolve({ stdout, stderr, code: error ? error.code : 0 })
    })
  })
}

// Parses `git status --porcelain=v2 --branch -z`.
function parseStatus(output) {
  const result = { branch: null, upstream: null, ahead: 0, behind: 0, files: [] }
  const parts = output.split('\0')
  for (let i = 0; i < parts.length; i += 1) {
    const line = parts[i]
    if (!line) continue
    if (line.startsWith('# branch.head ')) {
      const head = line.slice(14)
      result.branch = head === '(detached)' ? null : head
    } else if (line.startsWith('# branch.upstream ')) {
      result.upstream = line.slice(18)
    } else if (line.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(line)
      if (match) {
        result.ahead = Number(match[1])
        result.behind = Number(match[2])
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ') || line.startsWith('u ')) {
      const fields = line.split(' ')
      const xy = fields[1]
      const pathStart = line.startsWith('1 ') ? 8 : line.startsWith('2 ') ? 9 : 10
      const path = fields.slice(pathStart).join(' ')
      if (line.startsWith('2 ')) i += 1 // the original path of a rename follows
      const conflict = line.startsWith('u ')
      result.files.push({ path, index: xy[0], worktree: xy[1], staged: !conflict && xy[0] !== '.', untracked: false, conflict })
    } else if (line.startsWith('? ')) {
      result.files.push({ path: line.slice(2), index: '?', worktree: '?', staged: false, untracked: true, conflict: false })
    }
  }
  return result
}

async function status(cwd) {
  const top = await git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true })
  if (top.code !== 0) return { repo: false }
  const root = top.stdout.trim()
  const out = await git(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])
  return { repo: true, root, ...parseStatus(out.stdout), ...(await operation(root)) }
}

// ---- merge conflicts (RFC 0007) ----

// Which operation stopped for conflicts, if any, and the name of what is coming in.
async function operation(root) {
  const marks = { merge: 'MERGE_HEAD', 'cherry-pick': 'CHERRY_PICK_HEAD', revert: 'REVERT_HEAD', rebase: 'rebase-merge', 'rebase-apply': 'rebase-apply' }
  const fsp = require('node:fs')
  for (const [name, mark] of Object.entries(marks)) {
    const where = (await git(root, ['rev-parse', '--git-path', mark], { allowFail: true })).stdout.trim()
    if (!where || !fsp.existsSync(require('node:path').resolve(root, where))) continue
    const op = name === 'rebase-apply' ? 'rebase' : name
    let incoming = null
    if (op === 'merge' || op === 'cherry-pick' || op === 'revert') {
      incoming = (await git(root, ['name-rev', '--name-only', '--always', mark], { allowFail: true })).stdout.trim() || null
    } else {
      const onto = (await git(root, ['rev-parse', '--git-path', `${mark}/onto`], { allowFail: true })).stdout.trim()
      const ontoSha = onto ? readText(require('node:path').resolve(root, onto)).trim() : ''
      if (ontoSha) incoming = (await git(root, ['name-rev', '--name-only', '--always', ontoSha], { allowFail: true })).stdout.trim() || null
    }
    return { operation: op, incoming }
  }
  return { operation: null, incoming: null }
}

function readText(file) {
  try {
    return require('node:fs').readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

// A file inside the repository, never outside it (the name comes from the window).
function repoFile(root, file) {
  const path = require('node:path')
  const full = path.resolve(root, String(file))
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error('That file is outside the repository.')
  return full
}

const blockId = (block) => require('node:crypto').createHash('sha256').update(JSON.stringify([block.ours, block.base, block.theirs])).digest('hex').slice(0, 16)

// Splits a file with conflict markers into runs of plain lines and conflict blocks (each side as its own lines).
// Handles the diff3 and zdiff3 styles (a "|||||||" base section) as well as the default.
function parseConflicts(text) {
  const lines = text.split('\n')
  const parts = []
  let plain = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.startsWith('<<<<<<<')) {
      const block = { oursLabel: line.slice(7).trim(), theirsLabel: '', ours: [], base: null, theirs: [] }
      let section = 'ours'
      let j = i + 1
      let closed = false
      for (; j < lines.length; j += 1) {
        const l = lines[j]
        if (section === 'ours' && l.startsWith('|||||||')) { section = 'base'; block.base = []; continue }
        if ((section === 'ours' || section === 'base') && l.startsWith('=======')) { section = 'theirs'; continue }
        if (section === 'theirs' && l.startsWith('>>>>>>>')) { block.theirsLabel = l.slice(7).trim(); closed = true; break }
        block[section].push(l)
      }
      if (closed) {
        parts.push({ lines: plain }, { block })
        plain = []
        i = j + 1
        continue
      }
    }
    // not part of a conflict (or markers that never close): keep the line as it is
    plain.push(line)
    i += 1
  }
  parts.push({ lines: plain })
  return parts
}

const asText = (block) => ({ oursLabel: block.oursLabel, theirsLabel: block.theirsLabel, ours: block.ours.join('\n'), base: block.base && block.base.join('\n'), theirs: block.theirs.join('\n') })

async function conflicts(cwd, file) {
  const { root } = await status(cwd)
  if (!root) throw new Error('This folder is not in a git repository.')
  const text = readText(repoFile(root, file))
  if (text.includes('\0')) return { path: file, binary: true, blocks: [] }
  const blocks = parseConflicts(text).filter((p) => p.block).map((p, index) => {
    const block = asText(p.block)
    return { index, id: blockId(block), ...block }
  })
  return { path: file, binary: false, blocks }
}

// Keeps one side, both sides or the common base of one conflict block, and writes the file. Nothing is staged:
// "Mark resolved" runs `git add` in the terminal (RFC 0007).
async function resolveBlock(cwd, file, id, choice) {
  const { root } = await status(cwd)
  if (!root) throw new Error('This folder is not in a git repository.')
  const full = repoFile(root, file)
  const parts = parseConflicts(readText(full))
  const target = parts.find((p) => p.block && blockId(asText(p.block)) === id)
  if (!target) throw new Error('That conflict has changed in the file. Look at it again.')
  const b = target.block
  const kept = { ours: b.ours, theirs: b.theirs, both: [...b.ours, ...b.theirs], base: b.base ?? [] }[choice]
  if (!kept) throw new Error('Choose which side to keep.')
  const lines = parts.flatMap((p) => {
    if (p === target) return kept
    if (p.block) {
      const o = p.block
      return [`<<<<<<< ${o.oursLabel}`, ...o.ours, ...(o.base ? ['||||||| base', ...o.base] : []), '=======', ...o.theirs, `>>>>>>> ${o.theirsLabel}`]
    }
    return p.lines
  })
  require('node:fs').writeFileSync(full, lines.join('\n'))
  return conflicts(cwd, file)
}

async function diff(cwd, file, staged) {
  const { root } = await status(cwd)
  if (!root) return ''
  const tracked = await git(root, ['ls-files', '--error-unmatch', '--', file], { allowFail: true })
  if (tracked.code !== 0) {
    const out = await git(root, ['diff', '--no-index', '--', '/dev/null', file], { allowFail: true })
    return out.stdout
  }
  const out = await git(root, ['diff', ...(staged ? ['--cached'] : []), '--', file])
  return out.stdout
}

// Single-quotes a value for the shell, so a file name or message cannot become another command.
function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

// The git command an action runs, shown in the terminal as typed. Paths use `:/` so they work from any folder.
function actionCommand(action, args = {}, state = {}) {
  switch (action) {
    case 'stage':
      return args.file ? `git add -- ${quote(`:/${args.file}`)}` : 'git add --all'
    case 'unstage':
      return args.file ? `git restore --staged -- ${quote(`:/${args.file}`)}` : 'git restore --staged -- :/'
    case 'commit':
      if (!args.message || !String(args.message).trim()) throw new Error('Write a commit message first.')
      return `git commit -m ${quote(String(args.message).trim())}`
    case 'switch':
      if (!args.branch) throw new Error('Choose a branch.')
      return `git switch ${args.create ? '-c ' : ''}${quote(args.branch)}`
    case 'pull':
      return 'git pull'
    case 'push':
      return state.upstream ? 'git push' : `git push -u origin ${quote(state.branch || 'HEAD')}`
    case 'fetch':
      return 'git fetch'
    case 'take': {
      // the whole file from one side; "ours" is HEAD, which during a rebase is the branch being rebased onto
      if (!args.file) throw new Error('Choose a file.')
      if (args.side !== 'ours' && args.side !== 'theirs') throw new Error('Choose a side.')
      return `git checkout --${args.side} -- ${quote(`:/${args.file}`)}`
    }
    case 'resolved':
      if (!args.file) throw new Error('Choose a file.')
      return `git add -- ${quote(`:/${args.file}`)}`
    case 'continue':
    case 'abort':
      if (!state.operation) throw new Error('No merge, rebase, cherry-pick or revert is in progress.')
      return `git ${state.operation} --${action}`
    default:
      throw new Error(`Unknown git action: ${action}`)
  }
}

// ---- code hosts (phase 2) ----

function parseRemote(url) {
  if (!url) return null
  const trimmed = url.trim()
  let host
  let path
  const scp = /^[^@]+@([^:]+):(.+)$/.exec(trimmed)
  if (scp) {
    host = scp[1]
    path = scp[2]
  } else {
    try {
      const parsed = new URL(trimmed)
      host = parsed.hostname
      path = parsed.pathname.replace(/^\//, '')
    } catch {
      return null
    }
  }
  path = path.replace(/\.git$/, '').replace(/\/$/, '')
  const kind = host === 'github.com' || host.endsWith('.github.com') ? 'github' : host.includes('gitlab') ? 'gitlab' : null
  return { host, path, kind }
}

function apiBase(kind, settings) {
  if (kind === 'github') return process.env.ELOTERM_GITHUB_API || 'https://api.github.com'
  return `${process.env.ELOTERM_GITLAB_URL || settings.git.codeHost.gitlab.baseUrl || 'https://gitlab.com'}/api/v4`
}

function oauthBase(kind, settings) {
  if (kind === 'github') return process.env.ELOTERM_GITHUB_OAUTH || 'https://github.com'
  return process.env.ELOTERM_GITLAB_URL || settings.git.codeHost.gitlab.baseUrl || 'https://gitlab.com'
}

function clientId(kind, settings) {
  if (kind === 'github') return process.env.ELOTERM_GITHUB_CLIENT_ID || settings.git.codeHost.github.clientId
  return process.env.ELOTERM_GITLAB_CLIENT_ID || settings.git.codeHost.gitlab.clientId
}

async function api(kind, settings, token, path, options = {}) {
  const headers = kind === 'github'
    ? { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' }
    : { Authorization: `Bearer ${token}` }
  const response = await fetch(`${apiBase(kind, settings)}${path}`, {
    ...options,
    headers: { ...headers, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  })
  const text = await response.text()
  const body = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(body?.message || body?.error || `${response.status} ${response.statusText}`)
  return body
}

// OAuth device authorization (RFC 8628): works without a browser inside the app and needs no client secret.
async function deviceSignIn(kind, settings, onCode, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const id = clientId(kind, settings)
  if (!id) throw new Error(`No ${kind === 'github' ? 'GitHub' : 'GitLab'} OAuth app is set up. Add its client ID in Settings, or set ELOTERM_${kind.toUpperCase()}_CLIENT_ID.`)
  const base = oauthBase(kind, settings)
  const codeUrl = kind === 'github' ? `${base}/login/device/code` : `${base}/oauth/authorize_device`
  const tokenUrl = kind === 'github' ? `${base}/login/oauth/access_token` : `${base}/oauth/token`
  const scope = kind === 'github' ? 'repo' : 'api'
  const form = (data) => new URLSearchParams(data).toString()
  const start = await fetch(codeUrl, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_id: id, scope }) })
  const code = await start.json()
  if (!start.ok || !code.device_code) throw new Error(code.error_description || code.error || 'Could not start the sign-in.')
  onCode({ host: kind, userCode: code.user_code, verificationUri: code.verification_uri_complete || code.verification_uri })
  let interval = Math.max(1, Number(code.interval) || 5) * 1000
  const deadline = Date.now() + (Number(code.expires_in) || 900) * 1000
  while (Date.now() < deadline) {
    await sleep(interval)
    const poll = await fetch(tokenUrl, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: id, device_code: code.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }),
    })
    const result = await poll.json()
    if (result.access_token) return result.access_token
    if (result.error === 'slow_down') interval += 5000
    else if (result.error !== 'authorization_pending') throw new Error(result.error_description || result.error || 'Sign-in failed.')
  }
  throw new Error('The sign-in code expired. Try again.')
}

async function repoInfo(cwd) {
  const state = await status(cwd)
  if (!state.repo) return null
  const remote = await git(state.root, ['remote', 'get-url', 'origin'], { allowFail: true })
  const parsed = parseRemote(remote.stdout)
  return parsed ? { ...parsed, branch: state.branch, root: state.root } : null
}

async function pullRequest(cwd, settings, getToken) {
  const repo = await repoInfo(cwd)
  if (!repo || !repo.kind || !repo.branch) return null
  const token = await getToken(repo.kind)
  // canConnect says whether an OAuth app is set up, so the panel offers Settings instead of a button that fails (RFC 0007)
  if (!token) return { host: repo.kind, connected: false, canConnect: Boolean(clientId(repo.kind, settings)) }
  try {
    if (repo.kind === 'github') {
      const owner = repo.path.split('/')[0]
      const pulls = await api('github', settings, token, `/repos/${repo.path}/pulls?state=all&head=${encodeURIComponent(`${owner}:${repo.branch}`)}`)
      const pr = pulls[0]
      if (!pr) return { host: 'github', connected: true }
      const [reviews, checks] = await Promise.all([
        api('github', settings, token, `/repos/${repo.path}/pulls/${pr.number}/reviews`),
        api('github', settings, token, `/repos/${repo.path}/commits/${pr.head.sha}/check-runs`),
      ])
      const latest = new Map()
      for (const review of reviews) latest.set(review.user?.login, review.state)
      const states = [...latest.values()]
      const runs = checks.check_runs || []
      return {
        host: 'github',
        connected: true,
        number: pr.number,
        title: pr.title,
        state: pr.merged_at ? 'merged' : pr.state,
        url: pr.html_url,
        reviews: { approved: states.filter((s) => s === 'APPROVED').length, changesRequested: states.filter((s) => s === 'CHANGES_REQUESTED').length },
        checks: {
          total: runs.length,
          passed: runs.filter((r) => r.conclusion === 'success').length,
          failed: runs.filter((r) => ['failure', 'timed_out', 'cancelled', 'action_required'].includes(r.conclusion)).length,
          pending: runs.filter((r) => r.status !== 'completed').length,
        },
      }
    }
    const project = encodeURIComponent(repo.path)
    const list = await api('gitlab', settings, token, `/projects/${project}/merge_requests?source_branch=${encodeURIComponent(repo.branch)}`)
    const mr = list[0]
    if (!mr) return { host: 'gitlab', connected: true }
    const [detail, approvals] = await Promise.all([
      api('gitlab', settings, token, `/projects/${project}/merge_requests/${mr.iid}`),
      api('gitlab', settings, token, `/projects/${project}/merge_requests/${mr.iid}/approvals`).catch(() => ({ approved_by: [] })),
    ])
    const pipeline = detail.head_pipeline?.status
    return {
      host: 'gitlab',
      connected: true,
      number: mr.iid,
      title: mr.title,
      state: mr.state,
      url: mr.web_url,
      reviews: { approved: (approvals.approved_by || []).length, changesRequested: 0 },
      checks: pipeline
        ? { total: 1, passed: pipeline === 'success' ? 1 : 0, failed: pipeline === 'failed' ? 1 : 0, pending: ['running', 'pending', 'created'].includes(pipeline) ? 1 : 0 }
        : { total: 0, passed: 0, failed: 0, pending: 0 },
    }
  } catch (error) {
    return { host: repo.kind, connected: true, error: error.message }
  }
}

async function createPullRequest(cwd, input, settings, getToken) {
  const repo = await repoInfo(cwd)
  if (!repo || !repo.kind) throw new Error('This repository is not on GitHub or GitLab.')
  if (!repo.branch) throw new Error('Switch to a branch first.')
  const token = await getToken(repo.kind)
  if (!token) throw new Error(`Connect ${repo.kind === 'github' ? 'GitHub' : 'GitLab'} first.`)
  if (!input.title) throw new Error('Write a title.')
  if (repo.kind === 'github') {
    await api('github', settings, token, `/repos/${repo.path}/pulls`, {
      method: 'POST',
      body: JSON.stringify({ title: input.title, body: input.body || '', head: repo.branch, base: input.base || 'main' }),
    })
  } else {
    await api('gitlab', settings, token, `/projects/${encodeURIComponent(repo.path)}/merge_requests`, {
      method: 'POST',
      body: JSON.stringify({ title: input.title, description: input.body || '', source_branch: repo.branch, target_branch: input.base || 'main' }),
    })
  }
  return pullRequest(cwd, settings, getToken)
}

function register({ ipcMain, host, keychain, settings, send }) {
  const getToken = (kind) => keychain.getSecret(`${kind}.token`)
  ipcMain.handle('git:status', (_event, cwd) => status(String(cwd)))
  ipcMain.handle('git:diff', (_event, cwd, file, staged) => diff(String(cwd), String(file), Boolean(staged)))
  ipcMain.handle('git:conflicts', (_event, cwd, file) => conflicts(String(cwd), String(file)))
  ipcMain.handle('git:resolve-block', (_event, cwd, file, id, choice) => resolveBlock(String(cwd), String(file), String(id), String(choice)))
  ipcMain.handle('git:action', async (_event, sessionId, cwd, action, args) => {
    const state = await status(String(cwd))
    if (!state.repo) throw new Error('This folder is not in a git repository.')
    const command = actionCommand(String(action), args || {}, state)
    // Runs in the person's terminal, visibly (RFC 0007): nothing changes the repository behind their back.
    const result = await host.request({ t: 'run', id: String(sessionId), command, timeoutMs: 5 * 60 * 1000 })
    return { exitCode: result.exitCode, command }
  })
  ipcMain.handle('git:pull-request', (_event, cwd) => pullRequest(String(cwd), settings.get(), getToken))
  ipcMain.handle('git:create-pull-request', (_event, cwd, input) => createPullRequest(String(cwd), input || {}, settings.get(), getToken))
  ipcMain.handle('git:connect-host', async (_event, kind) => {
    if (kind !== 'github' && kind !== 'gitlab') throw new Error('Unknown code host.')
    const token = await deviceSignIn(kind, settings.get(), (info) => {
      send('git:device-code', info)
      require('electron').shell.openExternal(info.verificationUri)
    })
    await keychain.setSecret(`${kind}.token`, token)
    return true
  })
  ipcMain.handle('git:disconnect-host', async (_event, kind) => {
    if (kind !== 'github' && kind !== 'gitlab') throw new Error('Unknown code host.')
    await keychain.deleteSecret(`${kind}.token`)
    return true
  })
  ipcMain.handle('git:host-status', async () => ({ github: await keychain.hasSecret('github.token'), gitlab: await keychain.hasSecret('gitlab.token') }))
}

module.exports = { register, git, parseStatus, parseRemote, actionCommand, quote, status, diff, conflicts, resolveBlock, parseConflicts, pullRequest, createPullRequest, deviceSignIn }
