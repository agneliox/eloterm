// File names in terminal output (RFC 0003): finds what looks like a path, with the line and column compilers and tools
// print after it. Whether the file exists is asked afterwards, so only real files become links.
export type FoundPath = { path: string; line: number | null; column: number | null; start: number; end: number }

const MAX = 40

export function pathsIn(text: string): FoundPath[] {
  const found: FoundPath[] = []
  // Python: File "app/main.py", line 12
  for (const m of text.matchAll(/\bFile "([^"]+)", line (\d+)/g)) {
    const start = m.index + 6
    found.push({ path: m[1], line: Number(m[2]), column: null, start, end: start + m[1].length })
  }
  for (const m of text.matchAll(/(?:\(\d+,\d+\)|[^\s"'`<>|=[\]{},;])+/g)) {
    let word = m[0]
    let start = m.index
    if (word.includes('://') || found.some((f) => start < f.end && start + word.length > f.start)) continue
    while (word.startsWith('(')) { word = word.slice(1); start += 1 }
    // src/app.ts:12:5, src/app.ts(12,5)
    const at = /^(.*?[^:(])(?::(\d+)(?::(\d+))?(?:[:).!?].*)?|\((\d+)(?:[,:](\d+))?\).*)$/.exec(word)
    let path = at ? at[1] : word.replace(/[.,:;!?)]+$/, '')
    // a word alone is a path only with a slash, a dot or a line number
    if (!path || (!at && !/[./]/.test(path)) || /^[.\-/~]+$/.test(path) || path.startsWith('-')) continue
    if (path.length > 1024) continue
    const end = at ? start + at[1].length + (at[2] ? 1 + at[2].length + (at[3] ? 1 + at[3].length : 0) : word.indexOf(')', at[1].length) + 1 - at[1].length) : start + path.length
    // git writes a/src/app.ts and b/src/app.ts in its diffs
    const git = /^[ab]\//.test(path) && /^(diff --git |--- |\+\+\+ )/.test(text)
    if (git) { path = path.slice(2); start += 2 }
    found.push({ path, line: at ? Number(at[2] ?? at[4]) : null, column: at && (at[3] ?? at[5]) ? Number(at[3] ?? at[5]) : null, start, end })
    if (found.length >= MAX) break
  }
  return found
}
