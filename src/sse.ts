export async function* readEvents(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  let buffer = ''

  signal?.addEventListener('abort', cancel, { once: true })
  try {
    while (true) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) return
      buffer += decoder.decode(value, { stream: true })

      let separator: RegExpExecArray | null
      while ((separator = /\r?\n\r?\n/.exec(buffer))) {
        signal?.throwIfAborted()
        const lines = buffer.slice(0, separator.index).split(/\r?\n/)
        buffer = buffer.slice(separator.index + separator[0].length)
        let event = 'message'
        const data: string[] = []
        for (const line of lines) {
          const field = /^(event|data): ?(.*)$/.exec(line)
          if (field?.[1] === 'event') event = field[2] ?? ''
          if (field?.[1] === 'data') data.push(field[2] ?? '')
        }
        if (data.length) yield { event, data: data.join('\n') }
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
}
