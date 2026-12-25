// Skills in the open Agent Skills format (RFC 0008): a folder with a SKILL.md whose front matter gives a name and a
// description. Personal skills live in ~/.config/orbit-terminal/skills, project skills in <folder>/.orbit/skills.
// The assistant sees only names and descriptions until it loads a skill with the load_skill tool.
const fs = require('node:fs')
const path = require('node:path')
const paths = require('../lib/paths.cjs')

function parseFrontMatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  const meta = {}
  if (!match) return { meta, body: text }
  for (const line of match[1].split(/\r?\n/)) {
    const m = /^([A-Za-z_-]+):\s*(.*)$/.exec(line)
    if (m) meta[m[1]] = m[2].replace(/^["']|["']$/g, '').trim()
  }
  return { meta, body: text.slice(match[0].length) }
}

// Project skill folders: the cwd and each parent up to the home folder or the file system root.
function projectDirs(cwd) {
  const dirs = []
  if (!cwd) return dirs
  let dir = path.resolve(cwd)
  for (let i = 0; i < 20; i++) {
    dirs.push(path.join(dir, '.orbit', 'skills'))
    const parent = path.dirname(dir)
    if (parent === dir || dir === require('node:os').homedir()) break
    dir = parent
  }
  return dirs
}

function listSkills(cwd) {
  const found = new Map()
  // project skills first, so a project's skill wins over a personal one with the same name
  for (const [scope, dir] of [...projectDirs(cwd).map((d) => ['project', d]), ['personal', paths.skillsDir()]]) {
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const file = path.join(dir, entry.name, 'SKILL.md')
      let text
      try {
        text = fs.readFileSync(file, 'utf8')
      } catch {
        continue
      }
      const { meta } = parseFrontMatter(text)
      const name = meta.name || entry.name
      if (!found.has(name)) found.set(name, { name, description: meta.description || '', path: file, scope })
    }
  }
  return [...found.values()]
}

function loadSkill(cwd, name) {
  const skill = listSkills(cwd).find((s) => s.name === name)
  if (!skill) return null
  const { body } = parseFrontMatter(fs.readFileSync(skill.path, 'utf8'))
  const files = fs.readdirSync(path.dirname(skill.path)).filter((f) => f !== 'SKILL.md')
  return { ...skill, body: body.slice(0, 40000), files }
}

module.exports = { listSkills, loadSkill, parseFrontMatter }
