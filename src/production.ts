// Which terminals are on a host the person marked as production (RFC 0003): through the profile they opened, or through
// an `ssh` typed in any terminal. Hosts are written as a name, an alias or a pattern such as *.example.com.

// The destination of an ssh command line, or null when it is not one. Options that take a value are skipped with it.
export function sshDestination(command: string | null | undefined): string | null {
  const words = (command ?? '').trim().split(/\s+/)
  while (words.length && /^[A-Za-z_]\w*=/.test(words[0])) words.shift()
  if (!/(^|\/)(ssh|mosh|autossh)$/.test(words[0] ?? '')) return null
  for (let i = 1; i < words.length; i++) {
    const w = words[i]
    if (w === '--') return words[i + 1] ?? null
    if (/^-[A-Za-z0-9]*[BbcDEeFIiJLlmOopPQRSWw]$/.test(w)) i += 1
    else if (!w.startsWith('-')) return w
  }
  return null
}

// user@host, ssh://user@host:port and [::1]:22 all name the same thing: the host
export function hostOf(destination: string) {
  return destination.replace(/^ssh:\/\//, '').replace(/^[^@]*@/, '').replace(/^\[([^\]]+)\](:\d+)?$/, '$1').replace(/^([^:]+):\d+$/, '$1').toLowerCase()
}

export function isMarked(destination: string | null | undefined, hosts: string[]) {
  if (!destination) return false
  const host = hostOf(destination)
  return hosts.some((entry) => {
    const wanted = hostOf(entry.trim())
    if (!wanted) return false
    const re = new RegExp(`^${wanted.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
    return re.test(host)
  })
}
