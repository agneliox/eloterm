// Secret filters (RFC 0010): applied before anything is saved to history (RFC 0006), sent to AI
// (RFC 0008) or synced (RFC 0009). Matches are masked.
const MASK = '••••'

// Each rule masks only the secret part; the surrounding words stay so the command is still readable.
const RULES = [
  // Private key blocks
  { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, replace: () => `-----BEGIN PRIVATE KEY-----${MASK}` },
  // Credentials inside URLs: scheme://user:password@host
  { name: 'url-credentials', re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]+)(@)/gi, replace: (_m, a, _p, c) => `${a}${MASK}${c}` },
  // Authorization headers
  { name: 'bearer', re: /\b(Bearer|Basic|token)\s+([A-Za-z0-9._~+/=-]{12,})/g, replace: (_m, a) => `${a} ${MASK}` },
  // Well-known token shapes
  { name: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { name: 'openai-key', re: /\bsk-(proj-)?[A-Za-z0-9_-]{20,}/g },
  { name: 'github-token', re: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g },
  { name: 'gitlab-token', re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { name: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'aws-access-key', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  // NAME_KEY=value, export API_TOKEN=value, PASSWORD=value
  {
    name: 'secret-variable',
    re: /\b((?:export\s+)?[A-Za-z_][A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?)[A-Za-z0-9_]*\s*=\s*)("[^"]*"|'[^']*'|[^\s;&|]+)/gi,
    replace: (_m, a) => `${a}${MASK}`,
  },
  // password=value, token: value, --password value, --token=value
  {
    name: 'secret-option',
    re: /((?:--?|\b)(?:password|passwd|pass|token|secret|api[-_]?key|access[-_]?key|client[-_]?secret)(?:\s*[=:]\s*|\s+))("[^"]*"|'[^']*'|[^\s;&|]+)/gi,
    replace: (_m, a) => `${a}${MASK}`,
  },
  // mysql -pPASSWORD
  { name: 'mysql-password', re: /(\bmysql(?:dump)?\b[^\n]*?\s-p)([^\s]+)/g, replace: (_m, a) => `${a}${MASK}` },
]

function maskSecrets(text) {
  if (!text) return { text: text || '', found: 0 }
  let found = 0
  let result = text
  for (const rule of RULES) {
    result = result.replace(rule.re, (...args) => {
      const match = args[0]
      if (match.includes(MASK)) return match
      found += 1
      return rule.replace ? rule.replace(...args) : MASK
    })
  }
  return { text: result, found }
}

// Where the secrets are in a text, as [start, end] pairs: the part each rule would mask, without the words around it.
function secretSpans(text) {
  const spans = []
  for (const rule of RULES) {
    for (const m of String(text || '').matchAll(rule.re)) {
      const [whole] = m
      if (whole.includes(MASK)) continue
      let start = 0
      let end = whole.length
      if (rule.replace) {
        const [before, after] = rule.replace(...m).split(MASK)
        if (whole.startsWith(before) && whole.endsWith(after)) {
          start = before.length
          end -= after.length
        }
      }
      if (end > start) spans.push([m.index + start, m.index + end])
    }
  }
  return spans
}

function hasSecrets(text) {
  return maskSecrets(text).found > 0
}

module.exports = { maskSecrets, secretSpans, hasSecrets, MASK }
