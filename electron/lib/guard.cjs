// The production guard (RFC 0003): which commands are worth a question before they run on a host marked as production.
// It is a seat belt, not a lock: it knows common destructive commands, and anything it does not know runs. A wrong
// question costs a click, so it asks only about commands that delete, stop or overwrite, and stays quiet otherwise.
const path = require('node:path')
const { splitCommands, words } = require('../ai/policy.cjs')

const WRAPPERS = new Set(['sudo', 'doas', 'nohup', 'time', 'env', 'command', 'exec', 'builtin', 'xargs', 'nice', 'ionice', 'timeout', 'watch'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ssh', 'su', 'eval'])
// options that take a value, so the value is not read as the program
const WITH_VALUE = { sudo: /^-[ugpCDhrt]$/, doas: /^-[uC]$/, env: /^-[uCS]$/, xargs: /^-[IiLlnPsEad]$/, nice: /^-n$/, ionice: /^-[cn]$/, timeout: /^-[ks]$/, watch: /^-n$/ }

const has = (args, ...names) => args.some((a) => names.includes(a))
// a short flag on its own or among others: -R, -Rf
const flag = (args, letter) => args.some((a) => new RegExp(`^-[A-Za-z]*${letter}`).test(a))
const plain = (args) => args.filter((a) => !a.startsWith('-'))

const DELETES = 'Deletes files'
const RULES = {
  rm: () => DELETES,
  rmdir: () => DELETES,
  unlink: () => DELETES,
  shred: () => DELETES,
  truncate: () => 'Empties files',
  dd: (a) => a.some((x) => x.startsWith('of=') && x !== 'of=/dev/null') && 'Overwrites a file or a disk',
  fdisk: (a) => !has(a, '-l') && 'Changes disk partitions',
  parted: (a) => !has(a, '-l') && 'Changes disk partitions',
  wipefs: () => 'Erases a disk',
  kill: (a) => !has(a, '-l', '-0') && 'Stops a process',
  killall: () => 'Stops processes',
  pkill: () => 'Stops processes',
  reboot: () => 'Restarts the machine',
  shutdown: (a) => !has(a, '-c') && 'Turns the machine off',
  halt: () => 'Turns the machine off',
  poweroff: () => 'Turns the machine off',
  init: (a) => has(a, '0', '6') && 'Turns the machine off',
  userdel: () => 'Deletes a user',
  deluser: () => 'Deletes a user',
  chown: (a) => (flag(a, 'R') || has(a, '--recursive')) && 'Changes the owner of a whole folder',
  chmod: (a) => (flag(a, 'R') || has(a, '--recursive')) && 'Changes permissions of a whole folder',
  crontab: (a) => flag(a, 'r') && 'Deletes the scheduled jobs',
  iptables: (a) => has(a, '-F', '-X', '--flush') && 'Removes firewall rules',
  ufw: (a) => has(a, 'reset', 'disable') && 'Removes firewall rules',
  find: (a) => (has(a, '-delete') || (has(a, '-exec', '-execdir', '-ok') && has(a, 'rm', '/bin/rm', 'shred'))) && DELETES,
  rsync: (a) => a.some((x) => x.startsWith('--delete') || x === '--remove-source-files') && DELETES,
  systemctl: (a) => has(a, 'stop', 'restart', 'disable', 'mask', 'kill', 'reboot', 'poweroff', 'isolate') && 'Stops or restarts a service',
  service: (a) => has(a, 'stop', 'restart') && 'Stops or restarts a service',
  docker: (a) => containers(a),
  podman: (a) => containers(a),
  'docker-compose': (a) => has(a, 'down', 'rm', 'stop', 'kill', 'restart') && 'Stops or removes containers',
  kubectl: (a) => has(plain(a), 'delete', 'drain', 'replace', 'scale', 'cordon') && 'Deletes or changes resources in the cluster',
  helm: (a) => has(plain(a), 'uninstall', 'delete', 'rollback') && 'Removes or rolls back a release',
  terraform: (a) => has(plain(a), 'destroy', 'apply') && 'Changes or destroys infrastructure',
  tofu: (a) => has(plain(a), 'destroy', 'apply') && 'Changes or destroys infrastructure',
  dropdb: () => 'Deletes a database',
  git: (a) => {
    const sub = plain(a)[0]
    if (sub === 'reset' && has(a, '--hard')) return 'Discards changes'
    if (sub === 'clean' && flag(a, 'f')) return 'Deletes untracked files'
    if (sub === 'push' && (flag(a, 'f') || a.some((x) => x.startsWith('--force') || x === '--delete' || x === '--mirror'))) return 'Overwrites a remote branch'
    return false
  },
}
for (const name of ['apt', 'apt-get', 'yum', 'dnf', 'pacman', 'apk']) RULES[name] = (a) => (has(a, 'remove', 'purge', 'autoremove', 'erase', 'del') || (name === 'pacman' && a.some((x) => /^-R/.test(x)))) && 'Removes packages'

function containers(a) {
  const p = plain(a)
  return (has(p, 'rm', 'rmi', 'stop', 'kill', 'prune', 'restart') || (p[0] === 'compose' && has(p, 'down'))) && 'Stops or removes containers'
}

// statements typed into psql, mysql or redis-cli, or given to them on the command line
const STATEMENTS = [
  [/\bdrop\s+(table|database|schema|index|view|user|role|collection)\b/i, 'Drops something from the database'],
  [/\btruncate\s+(table\s+)?["`\w]/i, 'Empties a table'],
  [/\bdelete\s+from\b/i, 'Deletes rows'],
  [/\bupdate\s+["`\w.]+\s+set\b(?![\s\S]*\bwhere\b)/i, 'Updates every row: there is no WHERE'],
  [/^\s*flush(all|db)\b/i, 'Empties the Redis database'],
  [/\bredis-cli\b.*\bflush(all|db)\b/i, 'Empties the Redis database'],
]

function destructive(line, depth = 0) {
  const text = String(line || '').slice(0, 20000)
  if (!text.trim() || depth > 4) return null
  // a command inside $( ) or backticks runs too
  for (const simple of splitCommands(text.replace(/\$\(|`|[<>]\(/g, ' ; ').replace(/\)/g, ' '))) {
    let w = words(simple)
    while (w.length) {
      const program = path.basename(w[0])
      if (!WRAPPERS.has(program)) break
      let i = 1
      while (i < w.length && (w[i].startsWith('-') || /^[A-Za-z_]\w*=/.test(w[i]))) i += WITH_VALUE[program]?.test(w[i]) ? 2 : 1
      if (program === 'timeout') i += 1 // the duration
      w = w.slice(i)
    }
    if (!w.length) continue
    const program = path.basename(w[0])
    const args = w.slice(1)
    if (SHELLS.has(program)) {
      // sh -c "…", ssh host "…": what matters is the command they are given
      for (const a of args) if (/\s/.test(a) || program === 'eval') { const inner = destructive(a, depth + 1); if (inner) return inner }
      if (program === 'ssh') { const inner = destructive(plain(args).slice(1).join(' '), depth + 1); if (inner) return inner }
      continue
    }
    if (/^mkfs(\.|$)/.test(program)) return 'Erases a disk'
    const reason = Object.hasOwn(RULES, program) && RULES[program](args)
    if (reason) return reason
  }
  for (const [re, reason] of STATEMENTS) if (re.test(text)) return reason
  return null
}

// A line read from the screen still has its prompt, whose shape Eloterm does not know on another machine: what follows
// each thing that could end a prompt is tried. Returns the command and why it asks, or null.
function check(lines) {
  for (const line of Array.isArray(lines) ? lines.slice(0, 200) : []) {
    const text = String(line || '').slice(0, 20000)
    const starts = [0, ...[...text.matchAll(/[$#%>❯➜»]\s+/g)].map((m) => m.index + m[0].length)]
    for (const start of starts) {
      const command = text.slice(start).trim()
      const reason = destructive(command)
      if (reason) return { command, reason }
    }
  }
  return null
}

module.exports = { destructive, check }
