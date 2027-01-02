// Reading recordings and making a copy that can be shared (RFC 0015). Secrets arrive in pieces (a typed password is
// echoed letter by letter, each in its own event), so they are looked for in the whole text, and every letter found is
// replaced in the event that holds it. The copy keeps its timing and its layout.
const { secretSpans } = require('./secrets.cjs')

function parse(text) {
  const lines = String(text).split('\n')
  let header
  try {
    header = JSON.parse(lines[0])
  } catch {
    throw new Error('This recording cannot be read.')
  }
  if (header?.version !== 2) throw new Error('This recording cannot be read.')
  const events = []
  for (const line of lines.slice(1)) {
    if (!line) continue
    try {
      const e = JSON.parse(line)
      if (Array.isArray(e) && typeof e[0] === 'number' && typeof e[1] === 'string' && typeof e[2] === 'string') events.push(e)
    } catch {
      // the last line can be cut when the machine went down
    }
  }
  return { header, events }
}

const serialize = ({ header, events }) => `${[header, ...events].map((l) => JSON.stringify(l)).join('\n')}\n`

/* eslint-disable no-control-regex -- these are the escape sequences being looked for */
const OSC = /\x1b\]([^\x07\x1b]*)(?:\x07|\x1b\\)/g
// everything that moves or colours but prints nothing, and the "space, carriage return" a shell wraps a long line with
const SILENT = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()*+].|\x1b[@-Z\\-_=>78]| \r(?!\n)|\r(?!\n)|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
/* eslint-enable no-control-regex */

// A recording without secrets, and how many were found. Window titles, folders and command marks travel in sequences
// nobody sees; they are left out, except images and links.
function masked({ header, events }) {
  const shown = events.filter((e) => e[1] === 'o')
  const starts = []
  let whole = ''
  for (const e of shown) {
    starts.push(whole.length)
    whole += e[2]
  }
  const keep = new Uint8Array(whole.length).fill(1)
  for (const m of whole.matchAll(OSC)) if (!/^(8;|1337;File=)/.test(m[1])) keep.fill(0, m.index, m.index + m[0].length)

  // the text as read on the screen, with where each letter came from
  const at = new Uint32Array(whole.length)
  const parts = []
  let length = 0
  let last = 0
  const take = (from, to) => {
    parts.push(whole.slice(from, to))
    for (let i = from; i < to; i++) at[length++] = i
  }
  for (const m of whole.matchAll(SILENT)) {
    take(last, m.index)
    last = m.index + m[0].length
  }
  take(last, whole.length)
  const text = parts.join('')

  const spans = secretSpans(text)
  // a secret found once is hidden everywhere it shows, such as the output of `echo $TOKEN`; a plain word is not, since
  // "tests pass quickly" looks like a password too
  const values = new Set(spans.map(([a, b]) => text.slice(a, b).replace(/^["']|["']$/g, '')).filter((v) => v.length >= 6 && /[^A-Za-z]/.test(v)))
  for (const value of values) for (let i = text.indexOf(value); i !== -1; i = text.indexOf(value, i + value.length)) spans.push([i, i + value.length])
  const letters = whole.split('')
  for (const [a, b] of spans) for (let i = a; i < b; i++) if (!/\s/.test(text[i])) letters[at[i]] = '*'

  const out = []
  let n = 0
  for (const e of events) {
    if (e[1] === 'o') {
      const from = starts[n]
      n += 1
      let data = ''
      for (let i = from; i < from + e[2].length; i++) if (keep[i]) data += letters[i]
      if (data) out.push([e[0], 'o', data])
    } else if (e[1] === 'r') out.push(e)
    else if (e[1] === 'm') {
      let label = e[2]
      for (const value of values) label = label.replaceAll(value, '*'.repeat(value.length))
      out.push([e[0], 'm', label])
    }
  }
  return { cast: { header: { version: 2, width: header.width, height: header.height, timestamp: header.timestamp }, events: out }, found: values.size }
}

module.exports = { parse, serialize, masked }
