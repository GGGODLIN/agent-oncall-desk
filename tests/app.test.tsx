import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../src/App'
import { recordings } from '../src/desk/replay'

const encoder = new TextEncoder()
const sse = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

function streamOf(text: string) {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(sse('text', text))
        controller.enqueue(sse('done', null))
        controller.close()
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}

function controlledStream() {
  let push!: (text: string) => void
  let finish!: () => void
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => { try { controller.enqueue(sse('text', text)) } catch { /* reader already gone */ } }
      finish = () => { try { controller.enqueue(sse('done', null)); controller.close() } catch { /* reader already gone */ } }
    },
  })
  return { response: new Response(body, { headers: { 'content-type': 'text/event-stream' } }), push: (t: string) => push(t), finish: () => finish() }
}

type ChatHandler = (body: unknown) => Response | Promise<Response>

function mockServer(config: { live: boolean; model: string | null }, chat: ChatHandler = () => new Response(null, { status: 503 })) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/config') return Response.json(config)
    if (url === '/api/chat') return chat(init?.body ? JSON.parse(String(init.body)) : null)
    return new Response(null, { status: 404 })
  }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const preset = (name: RegExp) => screen.findByRole('button', { name })

describe('App shell', () => {
  test('with no model configured it replays every preset without a key and labels the source honestly', async () => {
    mockServer({ live: false, model: null })
    render(<App replayDelayMs={0} />)
    expect((await screen.findByText(/SEEDED_FIXTURE/)).textContent).toContain('synthetic')

    fireEvent.click(await preset(/waiting on me/i))
    expect(await screen.findByRole('list', { name: /needs you/i })).toBeTruthy()
    expect(screen.getByTestId('source-badge').textContent).toBe('DETERMINISTIC_REPLAY')

    fireEvent.click(await preset(/quota go/i))
    expect(await screen.findByRole('group', { name: 'Group by' })).toBeTruthy()

    fireEvent.click(await preset(/hit a limit/i))
    expect((await screen.findAllByRole('meter')).length).toBeGreaterThan(0)
    expect(screen.getByTestId('source-badge').textContent).toBe('DETERMINISTIC_REPLAY')
    expect(vi.mocked(fetch).mock.calls.some(([url]) => url === '/api/chat')).toBe(false)
  })

  test('a live answer shows LIVE with the model name and sends the system prompt plus the question', async () => {
    let sent: { messages: { role: string; content: string }[] } | null = null
    mockServer({ live: true, model: 'demo-model' }, (body) => {
      sent = body as typeof sent
      return streamOf(recordings.waiting)
    })
    render(<App replayDelayMs={0} />)
    fireEvent.click(await preset(/waiting on me/i))
    expect(await screen.findByRole('list', { name: /needs you/i })).toBeTruthy()
    expect(screen.getByTestId('source-badge').textContent).toBe('LIVE · demo-model')
    expect(sent!.messages.at(-1)).toEqual({ role: 'user', content: 'Which sessions are waiting on me?' })
    expect(sent!.messages[0]!.role).toBe('system')
  })

  test('when the live model fails it says so and one click switches to replay, labelled as replay', async () => {
    mockServer({ live: true, model: 'demo-model' }, () => Response.json({ error: 'Model request failed.' }, { status: 502 }))
    render(<App replayDelayMs={0} />)
    fireEvent.click(await preset(/hit a limit/i))
    const banner = await screen.findByRole('alert')
    expect(banner.textContent).toContain('Model request failed.')
    expect(screen.getByTestId('source-badge').textContent).toBe('CONNECTED · demo-model')
    fireEvent.click(screen.getByRole('button', { name: /use replay/i }))
    expect((await screen.findAllByRole('meter')).length).toBeGreaterThan(0)
    expect(screen.getByTestId('source-badge').textContent).toBe('DETERMINISTIC_REPLAY')
  })

  test('before any live answer the badge names the connected model without claiming LIVE', async () => {
    mockServer({ live: true, model: 'demo-model' })
    render(<App replayDelayMs={0} />)
    await waitFor(() => expect((screen.getByRole('button', { name: /waiting on me/i }) as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByTestId('source-badge').textContent).toBe('CONNECTED · demo-model')
  })

  test('asking is disabled until the app knows whether a live model is configured', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/config') { await gate; return Response.json({ live: true, model: 'demo-model' }) }
      return streamOf(recordings.waiting)
    }))
    render(<App replayDelayMs={0} />)
    const button = await preset(/waiting on me/i)
    expect((button as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { release() })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(button)
    expect(await screen.findByRole('list', { name: /needs you/i })).toBeTruthy()
    expect(screen.getByTestId('source-badge').textContent).toBe('LIVE · demo-model')
  })

  test('LIVE appears only once the live model has sent part of the screen', async () => {
    const stream = controlledStream()
    mockServer({ live: true, model: 'demo-model' }, () => stream.response)
    render(<App replayDelayMs={0} />)
    fireEvent.click(await preset(/hit a limit/i))
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => url === '/api/chat')).toBe(true))
    expect(screen.getByTestId('source-badge').textContent).toBe('CONNECTED · demo-model')
    await act(async () => { stream.push('root = Desk("Quota risk", [])\n') })
    await waitFor(() => expect(screen.getByTestId('source-badge').textContent).toBe('LIVE · demo-model'))
    await act(async () => { stream.finish() })
  })

  test('late chunks from an abandoned answer never overwrite the newer screen', async () => {
    const first = controlledStream()
    let calls = 0
    mockServer({ live: true, model: 'demo-model' }, () => (++calls === 1 ? first.response : streamOf(recordings.waiting)))
    render(<App replayDelayMs={0} />)
    fireEvent.click(await preset(/hit a limit/i))
    await act(async () => { first.push('root = Desk("Stale answer", [])\n') })
    fireEvent.click(await preset(/waiting on me/i))
    expect(await screen.findByRole('list', { name: /needs you/i })).toBeTruthy()
    await act(async () => {
      first.push('root = Desk("Stale answer again", [])\n')
      first.finish()
    })
    expect(screen.queryByText(/Stale answer/)).toBeNull()
    expect(screen.getByRole('heading', { name: /waiting on you/i })).toBeTruthy()
  })
})
