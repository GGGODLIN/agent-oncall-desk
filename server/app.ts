import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { readEvents } from '../src/sse'

const MAX_TOKENS = 2000
const REQUEST_TIMEOUT_MS = 30_000
const REQUEST_FAILED = 'Model request failed.'
const REQUEST_TIMED_OUT = 'Model request timed out.'
// The system prompt alone is about 19 KB; anything far above that is not a desk question.
const MAX_BODY_BYTES = 64 * 1024
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

// Only pages served from this machine may spend the configured model key.
function isLocalOrigin(origin: string | undefined) {
  if (!origin) return true
  try {
    return LOCAL_HOSTS.has(new URL(origin).hostname)
  } catch {
    return false
  }
}

type AppOptions = {
  fetchUpstream?: typeof fetch
  baseUrl?: string
  apiKey?: string
  model?: string
  modelLabel?: string
  timeoutMs?: number
}

function safeTextBoundary(key: string, text: string) {
  if (!key) return text.length
  if (text.includes(key)) throw new Error(REQUEST_FAILED)
  // Withhold any suffix that could complete a credential in the next delta.
  let suffixLength = Math.min(text.length, key.length - 1)
  while (suffixLength > 0 && !text.endsWith(key.slice(0, suffixLength))) suffixLength--
  return text.length - suffixLength
}

async function* chatEvents(body: ReadableStream<Uint8Array>, apiKey: string, signal: AbortSignal, timeout: AbortSignal) {
  let pending = ''
  let sawText = false
  try {
    for await (const { event, data } of readEvents(body, signal)) {
      if (event === 'error') throw new Error(REQUEST_FAILED)
      if (data === '[DONE]') {
        if (!sawText && !pending.trim()) throw new Error(REQUEST_FAILED)
        if (pending) yield { event: 'text', data: pending }
        yield { event: 'done', data: null }
        return
      }

      const chunk = JSON.parse(data) as { error?: unknown; choices?: { delta?: { content?: unknown } }[] }
      if (chunk?.error != null) throw new Error(REQUEST_FAILED)
      const content = chunk?.choices?.[0]?.delta?.content
      if (typeof content !== 'string' || !content) continue

      const accumulated = pending + content
      const boundary = safeTextBoundary(apiKey, accumulated)
      const text = accumulated.slice(0, boundary)
      pending = accumulated.slice(boundary)
      if (text.trim()) sawText = true
      if (text) yield { event: 'text', data: text }
    }
    throw new Error(REQUEST_FAILED)
  } catch {
    yield { event: 'error', data: { error: timeout.aborted ? REQUEST_TIMED_OUT : REQUEST_FAILED } }
  }
}

export function createApp({
  fetchUpstream = fetch,
  baseUrl = process.env.OPENAI_BASE_URL,
  apiKey = process.env.OPENAI_API_KEY ?? '',
  model = process.env.OPENUI_MODEL,
  modelLabel = process.env.OPENUI_MODEL_LABEL,
  timeoutMs = REQUEST_TIMEOUT_MS,
}: AppOptions = {}) {
  const app = new Hono()
  const live = Boolean(baseUrl && model && (!apiKey || !model.includes(apiKey)))

  // The badge may show a public name when the configured id is a private gateway route.
  const label = modelLabel?.trim()
  const shownModel = label && !(apiKey && label.includes(apiKey)) ? label : model

  app.get('/api/config', (c) => c.json({ live, model: live ? shownModel : null }))

  app.post('/api/chat', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'Request too large.' }, 413) }), async (c) => {
    if (!isLocalOrigin(c.req.header('origin'))) return c.json({ error: 'Forbidden origin.' }, 403)
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: 'Expected application/json.' }, 415)
    if (!live || !baseUrl) return c.json({ error: 'Live model is not configured.' }, 503)

    const input = await c.req.json<{ messages?: unknown }>().catch(() => null)
    if (!Array.isArray(input?.messages) || input.messages.length === 0) {
      return c.json({ error: 'A non-empty messages array is required.' }, 400)
    }

    const timeout = AbortSignal.timeout(timeoutMs)
    const disconnect = new AbortController()
    const signal = AbortSignal.any([timeout, c.req.raw.signal, disconnect.signal])
    try {
      const headers = new Headers({ 'content-type': 'application/json', accept: 'text/event-stream' })
      if (apiKey) headers.set('authorization', `Bearer ${apiKey}`)
      const upstream = await fetchUpstream(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, messages: input.messages, stream: true, max_tokens: MAX_TOKENS }),
        signal,
        redirect: 'error',
      })
      if (!upstream.ok || !upstream.body || !upstream.headers.get('content-type')?.includes('text/event-stream')) {
        void upstream.body?.cancel().catch(() => {})
        return c.json({ error: REQUEST_FAILED }, 502)
      }

      const events = chatEvents(upstream.body, apiKey, signal, timeout)
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await events.next()
          if (next.done) {
            controller.close()
            return
          }
          const { event, data } = next.value
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        },
        async cancel() {
          disconnect.abort()
          await events.return(undefined)
        },
      })
      return new Response(body, {
        headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
      })
    } catch {
      return timeout.aborted ? c.json({ error: REQUEST_TIMED_OUT }, 504) : c.json({ error: REQUEST_FAILED }, 502)
    }
  })

  return app
}
