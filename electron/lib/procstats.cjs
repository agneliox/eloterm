// Session figures for the process panel (RFC 0003): the processes under a session's shell, CPU and memory, and the
// foreground process (used to recognise AI tools, RFC 0008). Read from /proc on Linux and from `ps` on macOS; Windows
// shows no process list yet (RFC 0002).
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const CLK_TCK = 100
const PAGE_SIZE = 4096

function readStat(pid) {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    const open = raw.indexOf('(')
    const close = raw.lastIndexOf(')')
    const comm = raw.slice(open + 1, close)
    const fields = raw.slice(close + 2).split(' ')
    // fields[0] is field 3 (state) in proc(5)
    return {
      pid,
      comm,
      state: fields[0],
      ppid: Number(fields[1]),
      pgrp: Number(fields[2]),
      tpgid: Number(fields[5]),
      ticks: Number(fields[11]) + Number(fields[12]),
      rss: Number(fields[21]) * PAGE_SIZE,
    }
  } catch {
    return null
  }
}

// `ps -A -o pid=,ppid=,pgid=,tpgid=,stat=,rss=,time=,args=` on macOS: rss in KiB, time as [[dd-]hh:]mm:ss[.cc].
function parsePs(output) {
  const stats = new Map()
  for (const line of String(output).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
    if (!m) continue
    const [, pid, ppid, pgrp, tpgid, state, rss, time, args] = m
    const [days, clock] = time.includes('-') ? time.split('-') : ['0', time]
    const seconds = clock.split(':').reduce((total, part) => total * 60 + Number(part), 0) + Number(days) * 86400
    const command = args.trim()
    stats.set(Number(pid), {
      pid: Number(pid),
      comm: path.basename(command.split(' ')[0] || ''),
      command,
      state: state[0],
      ppid: Number(ppid),
      pgrp: Number(pgrp),
      tpgid: Number(tpgid),
      ticks: Math.round(seconds * CLK_TCK),
      rss: Number(rss) * 1024,
    })
  }
  return stats
}

function allStats() {
  if (process.platform === 'darwin') {
    try {
      return parsePs(execFileSync('ps', ['-A', '-o', 'pid=,ppid=,pgid=,tpgid=,stat=,rss=,time=,args='], { encoding: 'utf8', timeout: 2000 }))
    } catch {
      return new Map()
    }
  }
  const stats = new Map()
  let names = []
  try {
    names = fs.readdirSync('/proc')
  } catch {
    return stats
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue
    const stat = readStat(Number(name))
    if (stat) stats.set(stat.pid, stat)
  }
  return stats
}

function readCwd(pid) {
  try {
    return fs.readlinkSync(`/proc/${pid}/cwd`)
  } catch {
    return null
  }
}

function readCmdline(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ')
  } catch {
    return ''
  }
}

class ProcSampler {
  constructor() {
    this.previous = new Map()
    this.previousAt = 0
  }

  // Returns the shell and everything under it, with CPU % since the previous sample.
  sample(rootPid) {
    const now = Date.now()
    const stats = allStats()
    const root = stats.get(rootPid)
    if (!root) return { processes: [], cpu: 0, memory: 0, foreground: null }
    const children = new Map()
    for (const stat of stats.values()) {
      if (!children.has(stat.ppid)) children.set(stat.ppid, [])
      children.get(stat.ppid).push(stat)
    }
    const tree = []
    const stack = [root]
    while (stack.length) {
      const current = stack.pop()
      tree.push(current)
      for (const child of children.get(current.pid) || []) stack.push(child)
    }
    const elapsed = this.previousAt ? (now - this.previousAt) / 1000 : 0
    let cpu = 0
    let memory = 0
    const processes = tree.map((stat) => {
      const before = this.previous.get(stat.pid)
      const cpuPercent = elapsed > 0 && before !== undefined ? Math.max(0, ((stat.ticks - before) / CLK_TCK / elapsed) * 100) : 0
      cpu += cpuPercent
      memory += stat.rss
      return {
        pid: stat.pid,
        name: stat.comm,
        command: stat.command ?? readCmdline(stat.pid),
        state: stat.state === 'R' ? 'running' : stat.state === 'Z' ? 'zombie' : stat.state === 'T' ? 'stopped' : 'idle',
        cpu: Math.round(cpuPercent * 10) / 10,
        memory: stat.rss,
        foreground: stat.pgrp === root.tpgid,
      }
    })
    this.previous = new Map(tree.map((stat) => [stat.pid, stat.ticks]))
    this.previousAt = now
    const foregroundProcess = processes.find((p) => p.foreground && p.pid !== rootPid) || null
    return {
      processes,
      cpu: Math.round(cpu * 10) / 10,
      memory,
      foreground: foregroundProcess ? { pid: foregroundProcess.pid, name: foregroundProcess.name, command: foregroundProcess.command } : null,
      cwd: readCwd(foregroundProcess ? foregroundProcess.pid : rootPid) || readCwd(rootPid),
    }
  }
}

module.exports = { ProcSampler, readCwd, parsePs }
