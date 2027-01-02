// Which of the processes under Eloterm's terminals listen on a TCP port (RFC 0003). Read from /proc on Linux, from
// `lsof` on macOS and from PowerShell on Windows. Only processes of the person's own terminals are looked at.
const fs = require('node:fs')
const { execFile } = require('node:child_process')
const { allStats, readCmdline } = require('./procstats.cjs')

const LISTEN = '0A'
const SHELL = /^-?(ba|z|fi|da|k|mk|tc|c)?sh$|^(pwsh|powershell|cmd|nu)(\.exe)?$/

// /proc/net/tcp writes an address as little-endian 32-bit words in hex.
function address(hex) {
  const bytes = []
  for (let i = 0; i < hex.length; i += 8) bytes.push(...Buffer.from(hex.slice(i, i + 8), 'hex').reverse())
  if (bytes.length === 4) return bytes.join('.')
  if (bytes.every((b) => b === 0)) return '::'
  if (bytes.slice(0, 15).every((b) => b === 0) && bytes[15] === 1) return '::1'
  if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 255) return bytes.slice(12).join('.')
  return Array.from({ length: 8 }, (_, i) => ((bytes[i * 2] << 8) | bytes[i * 2 + 1]).toString(16)).join(':')
}

// inode -> { address, port } for every listening socket in a /proc/net/tcp table
function parseProcNet(text) {
  const sockets = new Map()
  for (const line of String(text).split('\n').slice(1)) {
    const f = line.trim().split(/\s+/)
    if (f.length < 10 || f[3] !== LISTEN) continue
    const [host, port] = f[1].split(':')
    sockets.set(f[9], { address: address(host), port: parseInt(port, 16) })
  }
  return sockets
}

// `lsof -nP -iTCP -sTCP:LISTEN -Fpn`: a p line per process, then an n line per socket
function parseLsof(text) {
  const found = []
  let pid = null
  for (const line of String(text).split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1))
    const m = line[0] === 'n' && /^n(.*):(\d+)$/.exec(line)
    if (m && pid) found.push({ pid, address: m[1] === '*' ? '0.0.0.0' : m[1].replace(/^\[|\]$/g, ''), port: Number(m[2]) })
  }
  return found
}

function parseWindows(text) {
  try {
    const list = JSON.parse(text || '[]')
    return (Array.isArray(list) ? list : [list]).map((c) => ({ pid: c.OwningProcess, address: c.LocalAddress, port: c.LocalPort }))
  } catch {
    return []
  }
}

const run = (file, args) => new Promise((resolve) => execFile(file, args, { timeout: 8000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (_error, stdout) => resolve(stdout || '')))

// every pid under the sessions' shells -> which session, and how deep
function owners(sessions, stats) {
  const children = new Map()
  for (const s of stats.values()) children.set(s.ppid, [...(children.get(s.ppid) || []), s.pid])
  const found = new Map()
  for (const session of sessions) {
    const queue = [[session.pid, 0]]
    while (queue.length) {
      const [pid, depth] = queue.shift()
      if (!pid || found.has(pid)) continue
      found.set(pid, { sessionId: session.id, depth, shell: pid === session.pid })
      for (const child of children.get(pid) || []) queue.push([child, depth + 1])
    }
  }
  return found
}

async function sockets(pids) {
  if (process.platform === 'darwin') return parseLsof(await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']))
  if (process.platform === 'win32') return parseWindows(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-NetTCPConnection -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress']))
  const tables = new Map()
  const out = []
  for (const pid of pids) {
    let fds
    let space
    try {
      space = fs.readlinkSync(`/proc/${pid}/ns/net`)
      fds = fs.readdirSync(`/proc/${pid}/fd`)
    } catch {
      continue // gone, or another user's
    }
    // a process in its own network (a container) has its own table
    if (!tables.has(space)) {
      const table = new Map()
      for (const name of ['tcp', 'tcp6']) {
        try {
          for (const [inode, s] of parseProcNet(fs.readFileSync(`/proc/${pid}/net/${name}`, 'utf8'))) table.set(inode, s)
        } catch {
          // no IPv6
        }
      }
      tables.set(space, table)
    }
    for (const fd of fds) {
      try {
        const m = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`))
        const socket = m && tables.get(space).get(m[1])
        if (socket) out.push({ pid, ...socket })
      } catch {
        // closed meanwhile
      }
    }
  }
  return out
}

// One row per port and session. Workers that share their parent's socket are shown as the parent, and a server on both
// IPv4 and IPv6 once.
async function listPorts(sessions) {
  const stats = allStats()
  const tree = owners(sessions, stats)
  const rows = new Map()
  const found = (await sockets([...tree.keys()])).filter((s) => tree.has(s.pid))
  // a shell does not listen itself: a socket it holds came from the program that started it, and so do its children's copies
  const inherited = new Set(found.filter((s) => tree.get(s.pid).shell && SHELL.test(stats.get(s.pid)?.comm ?? '')).map((s) => `${s.address} ${s.port}`))
  for (const s of found) {
    if (inherited.has(`${s.address} ${s.port}`)) continue
    const owner = tree.get(s.pid)
    const key = `${owner.sessionId}:${s.port}`
    const known = rows.get(key)
    const everywhere = (a) => a === '0.0.0.0' || a === '::'
    if (known && known.depth <= owner.depth) {
      if (everywhere(s.address)) known.address = s.address
      continue
    }
    const stat = stats.get(s.pid)
    rows.set(key, { port: s.port, address: known && everywhere(known.address) ? known.address : s.address, pid: s.pid, name: stat?.comm ?? '', command: stat?.command ?? readCmdline(s.pid), sessionId: owner.sessionId, depth: owner.depth })
  }
  return [...rows.values()].sort((a, b) => a.port - b.port).map(({ depth: _depth, ...row }) => row)
}

module.exports = { listPorts, parseProcNet, parseLsof, parseWindows, owners }
