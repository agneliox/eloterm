// Eloterm AI (RFC 0008, RFC 0005): for signed-in devices, the server passes Anthropic Messages API requests on with the
// operator's own key, so people can use AI without a key of their own. Off unless ELOTERM_AI_ANTHROPIC_KEY is set.
// Requests and replies pass through and are never stored or logged; only a per-account count of requests per day is
// kept, for the daily limit. Unlike sync and live sessions this is not end-to-end encrypted: the model provider has to
// read the question, so the app says so before anyone chooses Eloterm AI (RFC 0010).
const UPSTREAM_TIMEOUT_MS = 10 * 60 * 1000

function config(env = process.env) {
  return {
    key: env.ELOTERM_AI_ANTHROPIC_KEY || null,
    upstream: (env.ELOTERM_AI_UPSTREAM || 'https://api.anthropic.com').replace(/\/$/, ''),
    models: (env.ELOTERM_AI_MODELS || 'claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5').split(',').map((m) => m.trim()).filter(Boolean),
    dailyRequests: Number(env.ELOTERM_AI_DAILY_REQUESTS) || 300,
  }
}

const today = () => new Date().toISOString().slice(0, 10)

// The device token comes as a bearer token or, from the Anthropic SDK, as the API key.
function tokenOf(req) {
  const header = req.headers.authorization || ''
  if (header.startsWith('Bearer ')) return header.slice(7)
  return req.headers['x-api-key'] || null
}

async function handle(server, req, res, p, search) {
  const ai = config()
  const device = server.store.deviceByToken(tokenOf(req))
  if (!device) return server.json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'Sign in to your Eloterm account to use Eloterm AI.' } })
  if (!ai.key) return server.json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'This Eloterm server does not offer Eloterm AI.' } })
  const used = server.store.aiUsage(device.accountId, today())

  if (req.method === 'GET' && p === '/ai') {
    return server.json(res, 200, { offered: true, models: ai.models, dailyRequests: ai.dailyRequests, usedToday: used })
  }
  if (req.method === 'GET' && p === '/ai/v1/models') {
    const data = ai.models.map((id) => ({ id, type: 'model', display_name: id, created_at: '2026-01-01T00:00:00Z' }))
    return server.json(res, 200, { data, has_more: false, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null })
  }
  if (req.method === 'POST' && p === '/ai/v1/messages') {
    const body = await server.body(req)
    if (!ai.models.includes(body.model)) {
      return server.json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: `Eloterm AI offers ${ai.models.join(', ')}.` } })
    }
    if (used >= ai.dailyRequests) {
      return server.json(res, 429, { type: 'error', error: { type: 'rate_limit_error', message: `You have used today's ${ai.dailyRequests} Eloterm AI requests. They reset at midnight UTC.` } })
    }
    server.store.countAiRequest(device.accountId, today())
    const headers = { 'content-type': 'application/json', 'x-api-key': ai.key, 'anthropic-version': req.headers['anthropic-version'] || '2023-06-01' }
    if (req.headers['anthropic-beta']) headers['anthropic-beta'] = req.headers['anthropic-beta']
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
    req.on('close', () => controller.abort()) // the person cancelled: stop paying for tokens nobody reads
    try {
      const upstream = await fetch(`${ai.upstream}/v1/messages${search}`, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal })
      res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' })
      for await (const chunk of upstream.body) res.write(chunk)
      res.end()
    } catch (error) {
      if (!res.headersSent) server.json(res, 502, { type: 'error', error: { type: 'api_error', message: 'Eloterm AI could not reach the model provider.' } })
      else res.end()
      if (error.name !== 'AbortError') process.stderr.write(`eloterm ai: ${error.message}\n`) // never the request itself
    } finally {
      clearTimeout(timer)
    }
    return undefined
  }
  return server.json(res, 404, { error: 'Not found.' })
}

module.exports = { handle, config }
