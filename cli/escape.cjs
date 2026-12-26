// SSH-style escapes for an attached terminal (RFC 0013): after Enter (or at the very start), `~.` detaches, `~?` lists
// the escapes, `~d` shows devices waiting for approval and `~~` sends one `~`. Anything else after `~` goes to the
// session with the `~`, so the shell never sees an escape and never loses a key.
const ESCAPES = {
  '.': 'detach',
  '?': 'help',
  d: 'devices',
}

class EscapeReader {
  constructor() {
    this.lineStart = true // the first key of a session counts as the start of a line, as in SSH
    this.tilde = false
  }

  // Takes what the person typed; returns what goes to the session and the escapes that were typed, in order.
  feed(text) {
    let data = ''
    const actions = []
    for (const ch of text) {
      if (this.tilde) {
        this.tilde = false
        if (ch === '~') {
          data += '~'
          this.lineStart = false
          continue
        }
        if (ESCAPES[ch]) {
          if (data) actions.push({ type: 'data', data })
          data = ''
          actions.push({ type: ESCAPES[ch] })
          this.lineStart = ESCAPES[ch] !== 'detach'
          continue
        }
        data += `~${ch}`
        this.lineStart = ch === '\r' || ch === '\n'
        continue
      }
      if (this.lineStart && ch === '~') {
        this.tilde = true
        continue
      }
      data += ch
      this.lineStart = ch === '\r' || ch === '\n'
    }
    if (data) actions.push({ type: 'data', data })
    return actions
  }
}

const HELP = [
  'Escapes (type them after Enter):',
  '  ~.  detach; the session keeps running (eloterm attach to come back)',
  '  ~d  devices waiting for approval',
  '  ~?  this list',
  '  ~~  type a ~',
].join('\r\n')

module.exports = { EscapeReader, HELP }
