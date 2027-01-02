// Blanks in a runbook's steps (RFC 0014): {version} is filled in before the run. Braces the shell uses itself stay as they are:
// ${HOME}, {a,b}, and anything between single quotes, as in awk '{print}'.
const BLANK = /\{([A-Za-z][A-Za-z0-9_-]{0,40})\}/g

function pieces(step: string) {
  const out: { text: string; quoted: boolean }[] = []
  let text = ''
  let quote: string | null = null
  const push = (quoted: boolean) => { if (text) out.push({ text, quoted }); text = '' }
  for (let i = 0; i < step.length; i++) {
    const c = step[i]
    if (c === '\\' && quote !== "'") { text += c + (step[++i] ?? ''); continue }
    if (c === '"' && quote !== "'") quote = quote ? null : '"'
    else if (c === "'" && quote !== '"') {
      if (quote) { text += c; push(true); quote = null; continue }
      push(false)
      quote = "'"
    }
    text += c
  }
  push(quote === "'")
  return out
}

const replaceBlanks = (text: string, value: (name: string, whole: string) => string) =>
  text.replace(BLANK, (whole: string, name: string, at: number) => (text[at - 1] === '$' || text[at - 1] === '\\' ? whole : value(name, whole)))

export function blanksIn(steps: string[]): string[] {
  const names = new Set<string>()
  for (const step of steps) for (const p of pieces(step)) if (!p.quoted) replaceBlanks(p.text, (name, whole) => { names.add(name); return whole })
  return [...names]
}

export function fill(step: string, values: Record<string, string>): string {
  return pieces(step).map((p) => (p.quoted ? p.text : replaceBlanks(p.text, (name, whole) => values[name] || whole))).join('')
}

// One command per line, as typed in the editor; a line ending in a backslash goes on in the next one.
export function stepsFrom(text: string): string[] {
  const steps: string[] = []
  let open = false
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (open) steps[steps.length - 1] += `\n${line}`
    else if (line.trim() && !line.trim().startsWith('#')) steps.push(line.trim())
    else continue
    open = /(^|[^\\])\\$/.test(line)
  }
  return steps
}
