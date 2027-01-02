// A copy of the repository per agent (RFC 0008, RFC 0007): a git worktree on a branch of its own, so several agents work
// on one repository at once without touching each other or the person's files. Each copy's changes can be read, brought
// into the person's folder (a squash merge, run visibly in their terminal) or deleted with its branch.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const paths = require('../lib/paths.cjs')
const { git, quote } = require('./git.cjs')

const DIFF_LIMIT = 200000
const SLOW = 5 * 60 * 1000 // checking out a large repository takes a while

const real = (p) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
const inside = (folder, p) => {
  const rel = path.relative(real(folder), real(p))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}
const slug = (text, max = 32) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, max).replace(/^-+|-+$/g, '') || 'task'

// The repository a folder belongs to, the same for all its worktrees; null outside a repository.
async function repoOf(cwd) {
  const out = await git(cwd, ['rev-parse', '--git-common-dir'], { allowFail: true })
  return out.code === 0 ? real(path.resolve(cwd, out.stdout.trim())) : null
}

class Worktrees {
  constructor({ file = path.join(paths.ensure(paths.dataDir()), 'agent-worktrees.json'), folder = paths.worktreesDir() } = {}) {
    this.file = file
    this.folder = folder
  }

  all() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'))
    } catch {
      return []
    }
  }

  save(list) {
    fs.writeFileSync(this.file, JSON.stringify(list, null, 2), { mode: 0o600 })
  }

  get(id) {
    const copy = this.all().find((w) => w.id === String(id))
    if (!copy) throw new Error('That copy is no longer there.')
    return copy
  }

  async create({ id, goal, cwd }) {
    const top = await git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true })
    if (top.code !== 0) throw new Error('This folder is not in a git repository, so the agent cannot get a copy of it.')
    const root = top.stdout.trim()
    const head = await git(root, ['rev-parse', '--verify', 'HEAD'], { allowFail: true })
    if (head.code !== 0) throw new Error('This repository has no commits yet. Commit something first, or start the agent without a copy.')
    const prefix = (await git(cwd, ['rev-parse', '--show-prefix'])).stdout.trim()
    const name = `${slug(goal)}-${String(id).slice(0, 8)}`
    const target = path.join(paths.ensure(this.folder), `${slug(path.basename(root))}-${name}`)
    const branch = `eloterm/${name}`
    await git(root, ['worktree', 'add', '-b', branch, target, head.stdout.trim()], { timeout: SLOW })
    const copy = { id: String(id), goal: String(goal).slice(0, 500), repo: await repoOf(root), root, path: real(target), branch, base: head.stdout.trim(), createdAt: Date.now(), broughtAt: null }
    this.save([...this.all(), copy])
    const start = path.join(copy.path, prefix)
    return { ...copy, cwd: fs.existsSync(start) ? start : copy.path }
  }

  // Everything different from the commit the copy started at, committed or not, new files included. Read through a
  // temporary index, so what the agent has staged stays as it is.
  async read(copy, run) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eloterm-index-'))
    try {
      const index = path.join(temp, 'index')
      const own = path.resolve(copy.path, (await git(copy.path, ['rev-parse', '--git-path', 'index'])).stdout.trim())
      if (fs.existsSync(own)) fs.copyFileSync(own, index)
      const options = { env: { GIT_INDEX_FILE: index }, timeout: SLOW }
      await git(copy.path, ['add', '--all', '--', ':/'], options)
      return await run((args) => git(copy.path, ['--literal-pathspecs', 'diff', '--cached', '--no-renames', '--no-ext-diff', '--no-color', ...args], options))
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  }

  async changes(id) {
    const copy = this.get(id)
    return this.read(copy, async (diff) => {
      const kinds = (await diff(['--name-status', '-z', copy.base])).stdout.split('\0')
      const kind = new Map()
      for (let i = 0; i + 1 < kinds.length; i += 2) kind.set(kinds[i + 1], kinds[i])
      return (await diff(['--numstat', '-z', copy.base])).stdout.split('\0').filter(Boolean).map((line) => {
        const [added, removed, ...rest] = line.split('\t')
        const file = rest.join('\t')
        return { path: file, status: kind.get(file) ?? 'M', added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) }
      })
    })
  }

  async diff(id, file) {
    const copy = this.get(id)
    // only files git lists as changed there
    if (!(await this.changes(id)).some((f) => f.path === String(file))) throw new Error('That file has no changes now.')
    const { stdout } = await this.read(copy, (diff) => diff([copy.base, '--', String(file)]))
    return { text: stdout.slice(0, DIFF_LIMIT), cut: stdout.length > DIFF_LIMIT }
  }

  // The copies of the repository `cwd` is in, newest first.
  async list(cwd) {
    const repo = cwd ? await repoOf(cwd) : null
    if (!repo) return []
    return Promise.all(this.all().filter((w) => w.repo === repo).reverse().map(async (copy) => {
      const shown = { id: copy.id, goal: copy.goal, path: copy.path, branch: copy.branch, createdAt: copy.createdAt, broughtAt: copy.broughtAt }
      try {
        return { ...shown, files: await this.changes(copy.id), error: null }
      } catch (error) {
        return { ...shown, files: [], error: fs.existsSync(copy.path) ? error.message : 'Its folder is gone.' }
      }
    }))
  }

  // Commits what the agent left uncommitted, on the copy's own branch, and gives the command that brings all of it into
  // the person's folder as staged changes. The person's folder changes only when that command runs, in their terminal.
  async bringCommand(id, cwd) {
    const copy = this.get(id)
    if ((await repoOf(cwd)) !== copy.repo || inside(copy.path, cwd)) throw new Error('Open a terminal in your own folder of this repository first.')
    if (!(await this.changes(id)).length) throw new Error('This copy has no changes to bring over.')
    await git(copy.path, ['add', '--all', '--', ':/'], { timeout: SLOW })
    const staged = await git(copy.path, ['diff', '--cached', '--quiet'], { allowFail: true })
    if (staged.code) await git(copy.path, ['commit', '--no-verify', '--no-gpg-sign', '-m', `Agent: ${copy.goal.split('\n')[0].slice(0, 64)}`], { timeout: SLOW })
    // the branch, unless the agent moved to another one
    const at = async (ref) => (await git(copy.path, ['rev-parse', '--verify', ref], { allowFail: true })).stdout.trim()
    const head = await at('HEAD')
    return `git merge --squash ${quote((await at(`refs/heads/${copy.branch}`)) === head ? copy.branch : head)}`
  }

  brought(id) {
    this.save(this.all().map((w) => (w.id === String(id) ? { ...w, broughtAt: Date.now() } : w)))
  }

  async discard(id) {
    const copy = this.get(id)
    // the list is a file on disk: never delete a folder outside Eloterm's own
    if (!inside(this.folder, copy.path) || real(copy.path) === real(this.folder)) throw new Error('That folder is not one of the agents\' copies.')
    const from = fs.existsSync(copy.root) ? copy.root : copy.repo
    if (fs.existsSync(from)) {
      const gone = await git(from, ['worktree', 'remove', '--force', copy.path], { allowFail: true, timeout: SLOW })
      if (gone.code && fs.existsSync(copy.path)) throw new Error(gone.stderr.trim() || 'The copy could not be deleted.')
      await git(from, ['branch', '-D', '--', copy.branch], { allowFail: true })
    } else {
      fs.rmSync(copy.path, { recursive: true, force: true }) // the repository itself is gone
    }
    this.save(this.all().filter((w) => w.id !== copy.id))
    return true
  }
}

module.exports = { Worktrees, repoOf, inside }
