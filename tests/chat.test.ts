// @vitest-environment node
import { expect, test } from 'vitest'
import { createApp } from '../server/app'

const apiKey = 'sk-fake-test-123'
const baseUrl = 'https://gateway.example/v1'
const model = 'test-model'
const messages = [{ role: 'user', content: 'How many sessions?' }]
const upstreamHeaders = { 'content-type': 'text/event-stream' }
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function upstreamText(content: string) {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\r\n\r\n`
}

function postChat(app: ReturnType<typeof createApp>) {
  return app.request('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages }),
  })
}

function expectNoKey(response: Response, body: string) {
  expect(encoder.encode(apiKey).length).toBeGreaterThan(0)
  expect(`${body}${JSON.stringify([...response.headers])}`.includes(apiKey), 'API key leaked').toBe(false)
}

test('streams text before upstream ends and caps the requested output', async () => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(controller) { upstream = controller } })
  const app = createApp({ baseUrl, apiKey, model, fetchUpstream: async (url, init) => {
    expect(url).toBe(`${baseUrl}/chat/completions`)
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('authorization') === `Bearer ${apiKey}`).toBe(true)
    expect(JSON.parse(String(init?.body))).toMatchObject({ model, messages, stream: true, max_tokens: 2000 })
    return new Response(body, { headers: upstreamHeaders })
  } })
  const firstFrame = encoder.encode(upstreamText('早'))
  const split = firstFrame.indexOf(0xe6) + 1
  upstream.enqueue(firstFrame.slice(0, split))
  upstream.enqueue(firstFrame.slice(split))

  const response = await postChat(app)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  const reader = response.body!.getReader()
  const first = decoder.decode((await reader.read()).value)
  expect(first).toBe('event: text\ndata: "早"\n\n')
  expectNoKey(response, first)

  upstream.enqueue(encoder.encode(`${upstreamText('班')}data: [DONE]\n\n`))
  upstream.close()
  expect(decoder.decode((await reader.read()).value)).toBe('event: text\ndata: "班"\n\n')
  expect(decoder.decode((await reader.read()).value)).toBe('event: done\ndata: null\n\n')
  expect((await reader.read()).done).toBe(true)
})

test('config returns live model metadata with no credentials or upstream URL', async () => {
  const response = await createApp({ baseUrl, apiKey, model }).request('/api/config')
  const body = await response.text()
  expect(response.status).toBe(200)
  expectNoKey(response, body)
  expect(JSON.parse(body)).toEqual({ live: true, model })
})

test('config shows the display label instead of the model id, while chat still calls the real id', async () => {
  let sentModel: unknown
  const app = createApp({ baseUrl, apiKey, model: 'gateway/route-alias-1', modelLabel: 'vendor-model', fetchUpstream: async (_url, init) => {
    sentModel = JSON.parse(String(init?.body)).model
    return sseUpstream('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n')()
  } })
  const config = await (await app.request('/api/config')).json()
  expect(config).toEqual({ live: true, model: 'vendor-model' })
  await (await postChat(app)).text()
  expect(sentModel).toBe('gateway/route-alias-1')
})

test('a display label that contains the key is never sent to the browser', async () => {
  const response = await createApp({ baseUrl, apiKey, model, modelLabel: `label-${apiKey}` }).request('/api/config')
  const body = await response.text()
  expectNoKey(response, body)
  expect(JSON.parse(body)).toEqual({ live: true, model })
})

test('a blank display label falls back to the model id', async () => {
  const config = await (await createApp({ baseUrl, apiKey, model, modelLabel: '  ' }).request('/api/config')).json()
  expect(config).toEqual({ live: true, model })
})

const echoedError = JSON.stringify({ error: { message: apiKey } })
const errorCases: { name: string; status: number; fetchUpstream: typeof fetch }[] = [
  { name: 'upstream 5xx', status: 502, fetchUpstream: async () => new Response(echoedError, { status: 503 }) },
  { name: 'HTTP 200 JSON error', status: 502, fetchUpstream: async () => new Response(echoedError, {
    headers: { 'content-type': 'application/json' },
  }) },
  { name: 'network error', status: 502, fetchUpstream: async () => { throw new Error(apiKey) } },
  { name: 'timeout before headers', status: 504, fetchUpstream: async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true })
  }) },
]

test.each(errorCases)('returns a bounded, sanitized error for $name', async ({ fetchUpstream, status }) => {
  expect(echoedError.includes(apiKey)).toBe(true)
  const response = await postChat(createApp({ baseUrl, apiKey, model, fetchUpstream, timeoutMs: 50 }))
  const body = await response.text()
  expect(response.status).toBe(status)
  expectNoKey(response, body)
  expect(JSON.parse(body)).toEqual({ error: status === 504 ? 'Model request timed out.' : 'Model request failed.' })
})

test.each([
  { name: 'upstream SSE error', end: `data: ${echoedError}\n\n`, error: 'Model request failed.' },
  { name: 'credential split across deltas', end: `${upstreamText(apiKey.slice(0, 7))}${upstreamText(apiKey.slice(7))}`, error: 'Model request failed.' },
  { name: 'timeout after headers and text', end: '', error: 'Model request timed out.' },
])('ends an open downstream stream with an explicit error for $name', async ({ end, error }) => {
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(encoder.encode(upstreamText('Partial answer') + end))
  } })
  const response = await postChat(createApp({ baseUrl, apiKey, model, timeoutMs: 100,
    fetchUpstream: async () => new Response(body, { headers: upstreamHeaders }),
  }))
  expect(response.status).toBe(200)
  const text = await response.text()
  expectNoKey(response, text)
  expect(text).toBe(`event: text\ndata: "Partial answer"\n\nevent: error\ndata: ${JSON.stringify({ error })}\n\n`)
})

const sseUpstream = (text: string) => async () => new Response(new ReadableStream<Uint8Array>({ start(controller) {
  controller.enqueue(encoder.encode(text))
  controller.close()
} }), { headers: upstreamHeaders })

test('an upstream that finishes without any text ends with an explicit error, not a silent empty answer', async () => {
  const response = await postChat(createApp({ baseUrl, apiKey, model, fetchUpstream: sseUpstream('data: [DONE]\n\n') }))
  const text = await response.text()
  expect(text).toContain('event: error')
  expect(text).not.toContain('event: done')
})

test('rejects chat requests from another origin or without a JSON body before calling the model', async () => {
  let calls = 0
  const app = createApp({ baseUrl, apiKey, model, fetchUpstream: async () => { calls++; return new Response(null, { status: 500 }) } })
  const foreign = await app.request('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ messages }),
  })
  expect(foreign.status).toBe(403)
  const form = await app.request('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify({ messages }),
  })
  expect(form.status).toBe(415)
  expect(calls).toBe(0)
  const local = await app.request('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
    body: JSON.stringify({ messages }),
  })
  expect(local.status).toBe(502)
  expect(calls).toBe(1)
})

test('rejects oversized chat bodies before calling the model', async () => {
  let calls = 0
  const app = createApp({ baseUrl, apiKey, model, fetchUpstream: async () => { calls++; return new Response(null, { status: 500 }) } })
  const huge = await app.request('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(70_000) }] }),
  })
  expect(huge.status).toBe(413)
  expect(calls).toBe(0)
})
