// One provider layer for every AI back end (RFC 0008): Anthropic (Claude) through the official SDK, OpenAI and any
// OpenAI-compatible server (Ollama included) through their chat completions API, and Google Gemini.
//
// Every back end is wrapped in a Conversation that keeps its own message history in the provider's native shape and
// exposes the same three calls: turn() streams one model reply (text and tool calls), addToolResults() answers the
// tool calls, and addUser() continues the chat. Keys come from the keychain (RFC 0010); nothing here logs them.
const Anthropic = require('@anthropic-ai/sdk')

const PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic (Claude)', needsKey: true },
  { id: 'openai', name: 'OpenAI or compatible', needsKey: true },
  { id: 'google', name: 'Google (Gemini)', needsKey: true },
  { id: 'ollama', name: 'Ollama (local)', needsKey: false },
  { id: 'orbit', name: 'Eloterm AI (your Eloterm account)', needsKey: false },
]

// Claude models that accept server-side refusal fallbacks (the API re-runs a declined request on a fallback model).
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'])

function anthropicUrl() {
  return process.env.ELOTERM_ANTHROPIC_URL || undefined
}

function geminiUrl() {
  return (process.env.ELOTERM_GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '')
}

// Checks a tool call's input against the tool's JSON schema (required keys and simple types). Tool inputs are model
// output: a truncated or malformed one must never run.
function validateInput(tool, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'The tool input is not an object.'
  const schema = tool.input_schema || {}
  for (const key of schema.required || []) {
    if (input[key] === undefined || input[key] === null || input[key] === '') return `Missing "${key}".`
  }
  for (const [key, spec] of Object.entries(schema.properties || {})) {
    if (input[key] === undefined) continue
    if (spec.type === 'string' && typeof input[key] !== 'string') return `"${key}" must be text.`
    if (spec.type === 'number' && typeof input[key] !== 'number') return `"${key}" must be a number.`
    if (spec.type === 'boolean' && typeof input[key] !== 'boolean') return `"${key}" must be true or false.`
  }
  return null
}

// Reads a server-sent events stream and yields the JSON in each `data:` line.
async function* sseJson(response) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true })
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '')
      buffer = buffer.slice(index + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') continue
      try {
        yield JSON.parse(data)
      } catch {
        // a keep-alive or a partial line from a non-conforming server: skip it
      }
    }
  }
}

async function httpError(response, provider) {
  let detail = ''
  try {
    const body = await response.json()
    detail = body?.error?.message || body?.message || ''
  } catch {
    // no JSON body
  }
  if (response.status === 401 || response.status === 403) return new Error(`${provider} refused the key${detail ? `: ${detail}` : '.'}`)
  if (response.status === 404) return new Error(`${provider} does not know that model or address${detail ? `: ${detail}` : '.'}`)
  if (response.status === 429) return new Error(`${provider} is rate limiting requests. Try again in a moment.`)
  return new Error(`${provider} answered ${response.status}${detail ? `: ${detail}` : '.'}`)
}

// ---- Anthropic (Claude), official SDK ----

class AnthropicConversation {
  constructor({ key, model, system, tools, baseURL = anthropicUrl() }) {
    this.client = new Anthropic({ apiKey: key, baseURL, maxRetries: 2 })
    this.model = model
    this.system = system
    this.tools = (tools || []).map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema, eager_input_streaming: true }))
    this.messages = []
  }

  addUser(text) {
    this.messages.push({ role: 'user', content: text })
  }

  addAssistantText(text) {
    this.messages.push({ role: 'assistant', content: text })
  }

  async turn({ onText, signal }) {
    const params = {
      model: this.model,
      max_tokens: 64000,
      system: this.system,
      messages: this.messages,
      output_config: { effort: 'medium' },
    }
    if (this.tools.length) params.tools = this.tools
    if (FALLBACK_MODELS.has(this.model)) {
      params.betas = ['server-side-fallback-2026-07-01']
      params.fallbacks = 'default'
    }
    const stream = this.client.beta.messages.stream(params, { signal })
    stream.on('text', (delta) => onText?.(delta))
    const message = await stream.finalMessage()
    if (message.stop_reason === 'refusal') {
      return { text: textOf(message.content), toolCalls: [], stop: 'refusal' }
    }
    const toolCalls = message.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input }))
    if (message.stop_reason === 'max_tokens' && toolCalls.length) {
      throw new Error('The reply was cut off before its tool call was complete.')
    }
    // the full content (thinking and fallback blocks included) goes back unchanged on the next request
    this.messages.push({ role: 'assistant', content: message.content })
    return { text: textOf(message.content), toolCalls, stop: toolCalls.length ? 'tool_use' : 'end' }
  }

  addToolResults(results) {
    this.messages.push({
      role: 'user',
      content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })),
    })
  }
}

function textOf(content) {
  return content.filter((b) => b.type === 'text').map((b) => b.text).join('')
}

// ---- OpenAI chat completions (OpenAI, Ollama, LM Studio, vLLM, …) ----

class OpenAiConversation {
  constructor({ key, model, system, tools, baseUrl, providerName }) {
    this.key = key
    this.model = model
    this.baseUrl = baseUrl.replace(/\/$/, '')
    this.providerName = providerName
    this.tools = (tools || []).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }))
    this.messages = [{ role: 'system', content: system }]
  }

  addUser(text) {
    this.messages.push({ role: 'user', content: text })
  }

  addAssistantText(text) {
    this.messages.push({ role: 'assistant', content: text })
  }

  async turn({ onText, signal }) {
    const body = { model: this.model, messages: this.messages, stream: true }
    if (this.tools.length) body.tools = this.tools
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) throw await httpError(response, this.providerName)
    let text = ''
    let finish = null
    const calls = []
    for await (const chunk of sseJson(response)) {
      const choice = chunk.choices?.[0]
      if (!choice) continue
      const delta = choice.delta || {}
      if (delta.content) {
        text += delta.content
        onText?.(delta.content)
      }
      for (const call of delta.tool_calls || []) {
        const slot = calls[call.index ?? calls.length] || (calls[call.index ?? calls.length] = { id: '', name: '', args: '' })
        if (call.id) slot.id = call.id
        if (call.function?.name) slot.name += call.function.name
        if (call.function?.arguments) slot.args += call.function.arguments
      }
      if (choice.finish_reason) finish = choice.finish_reason
    }
    const toolCalls = calls.filter(Boolean).map((c, i) => {
      let input
      try {
        input = c.args ? JSON.parse(c.args) : {}
      } catch {
        input = null
      }
      return { id: c.id || `call_${i}`, name: c.name, input }
    })
    if (finish === 'length' && toolCalls.length) throw new Error('The reply was cut off before its tool call was complete.')
    this.messages.push({
      role: 'assistant',
      content: text || null,
      ...(toolCalls.length
        ? { tool_calls: toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) }
        : {}),
    })
    return { text, toolCalls, stop: toolCalls.length ? 'tool_use' : 'end' }
  }

  addToolResults(results) {
    for (const r of results) this.messages.push({ role: 'tool', tool_call_id: r.id, content: r.content })
  }
}

// ---- Google Gemini ----

class GeminiConversation {
  constructor({ key, model, system, tools }) {
    this.key = key
    this.model = model
    this.system = system
    this.tools = tools?.length
      ? [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.input_schema })) }]
      : null
    this.contents = []
  }

  addUser(text) {
    this.contents.push({ role: 'user', parts: [{ text }] })
  }

  addAssistantText(text) {
    this.contents.push({ role: 'model', parts: [{ text }] })
  }

  async turn({ onText, signal }) {
    const body = { contents: this.contents, systemInstruction: { parts: [{ text: this.system }] } }
    if (this.tools) body.tools = this.tools
    const response = await fetch(`${geminiUrl()}/models/${encodeURIComponent(this.model)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.key },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) throw await httpError(response, 'Gemini')
    let text = ''
    const parts = []
    const toolCalls = []
    for await (const chunk of sseJson(response)) {
      for (const part of chunk.candidates?.[0]?.content?.parts || []) {
        parts.push(part)
        if (part.text) {
          text += part.text
          onText?.(part.text)
        }
        if (part.functionCall) {
          toolCalls.push({ id: `${part.functionCall.name}_${toolCalls.length}`, name: part.functionCall.name, input: part.functionCall.args || {} })
        }
      }
    }
    this.contents.push({ role: 'model', parts: parts.length ? parts : [{ text }] })
    return { text, toolCalls, stop: toolCalls.length ? 'tool_use' : 'end' }
  }

  addToolResults(results) {
    this.contents.push({
      role: 'user',
      parts: results.map((r) => ({ functionResponse: { name: r.name, response: { content: r.content, error: Boolean(r.isError) } } })),
    })
  }
}

// ---- entry points ----

function createConversation({ provider, key, model, baseUrl, system, tools }) {
  if (!model) throw new Error('Choose a model for this provider in Settings, AI.')
  switch (provider) {
    case 'anthropic':
      if (!key) throw new Error('Add an Anthropic key in Settings, AI.')
      return new AnthropicConversation({ key, model, system, tools })
    case 'orbit':
      // Eloterm AI speaks the Anthropic API through the Eloterm server, with this device's token (RFC 0008)
      if (!key) throw new Error('Sign in to your Eloterm account (the Account panel) to use Eloterm AI.')
      return new AnthropicConversation({ key, model, system, tools, baseURL: `${baseUrl}/ai` })
    case 'openai':
      if (!key) throw new Error('Add an OpenAI key in Settings, AI.')
      return new OpenAiConversation({ key, model, system, tools, baseUrl, providerName: 'OpenAI' })
    case 'ollama':
      return new OpenAiConversation({ key, model, system, tools, baseUrl, providerName: 'Ollama' })
    case 'google':
      if (!key) throw new Error('Add a Google key in Settings, AI.')
      return new GeminiConversation({ key, model, system, tools })
    default:
      throw new Error('Choose an AI provider in Settings, AI.')
  }
}

// Checks that the provider answers with this key, and lists its models when it can.
// Is Ollama running at its address (localhost unless the person changed it)? Asked only to offer local models when no
// provider is chosen (RFC 0008); nothing is sent but the request for the model list, and a quiet second ends it.
async function detectOllama(baseUrl, { timeoutMs = 1500 } = {}) {
  const base = String(baseUrl || 'http://localhost:11434/v1').replace(/\/$/, '')
  try {
    const response = await fetch(`${base}/models`, { signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return { running: false, baseUrl: base, models: [] }
    const body = await response.json()
    const models = (body.data || []).map((m) => String(m.id)).filter(Boolean).sort()
    return { running: true, baseUrl: base, models }
  } catch {
    return { running: false, baseUrl: base, models: [] }
  }
}

async function testProvider({ provider, key, baseUrl }) {
  try {
    if (provider === 'anthropic') {
      if (!key) return { ok: false, message: 'No key saved.' }
      const client = new Anthropic({ apiKey: key, baseURL: anthropicUrl(), maxRetries: 0 })
      const models = []
      for await (const model of client.models.list({ limit: 50 })) models.push(model.id)
      return { ok: true, message: `Connected. ${models.length} models available.`, models }
    }
    if (provider === 'orbit') {
      if (!key) return { ok: false, message: 'Sign in to your Eloterm account first.' }
      const response = await fetch(`${baseUrl}/ai`, { headers: { authorization: `Bearer ${key}` } })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) return { ok: false, message: body.error?.message || body.error || `The Eloterm server answered ${response.status}.` }
      return { ok: true, message: `Connected. ${Math.max(0, body.dailyRequests - body.usedToday)} of ${body.dailyRequests} requests left today.`, models: body.models }
    }
    if (provider === 'openai' || provider === 'ollama') {
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {} })
      if (!response.ok) throw await httpError(response, provider === 'ollama' ? 'Ollama' : 'OpenAI')
      const body = await response.json()
      const models = (body.data || []).map((m) => m.id)
      return { ok: true, message: `Connected. ${models.length} models available.`, models }
    }
    if (provider === 'google') {
      if (!key) return { ok: false, message: 'No key saved.' }
      const response = await fetch(`${geminiUrl()}/models`, { headers: { 'x-goog-api-key': key } })
      if (!response.ok) throw await httpError(response, 'Gemini')
      const body = await response.json()
      const models = (body.models || []).map((m) => String(m.name).replace(/^models\//, ''))
      return { ok: true, message: `Connected. ${models.length} models available.`, models }
    }
    return { ok: false, message: 'Unknown provider.' }
  } catch (error) {
    return { ok: false, message: friendlyError(error) }
  }
}

function friendlyError(error) {
  if (error instanceof Anthropic.AuthenticationError) return 'Anthropic refused the key.'
  if (error instanceof Anthropic.RateLimitError) return 'Anthropic is rate limiting requests. Try again in a moment.'
  if (error instanceof Anthropic.NotFoundError) return 'Anthropic does not know that model.'
  if (error instanceof Anthropic.APIConnectionError) return 'Could not reach Anthropic. Check the connection.'
  if (error instanceof Anthropic.APIError) return `Anthropic answered ${error.status}: ${error.message}`
  if (error?.name === 'AbortError') return 'Stopped.'
  if (error?.cause?.code === 'ECONNREFUSED') return 'Could not connect. Is the server running?'
  return error?.message || String(error)
}

// A model per task (RFC 0008): `provider:model` in Settings overrides the chosen provider's model for one task.
function resolveModel(ai, task) {
  const override = String((ai.taskModels || {})[task] || '').trim()
  const colon = override.indexOf(':')
  if (colon > 0 && PROVIDERS.some((p) => p.id === override.slice(0, colon)) && override.slice(colon + 1)) {
    return { provider: override.slice(0, colon), model: override.slice(colon + 1) }
  }
  return { provider: ai.provider, model: ai.provider ? ai.models[ai.provider] : '' }
}

module.exports = { PROVIDERS, createConversation, detectOllama, testProvider, validateInput, friendlyError, sseJson, resolveModel }
