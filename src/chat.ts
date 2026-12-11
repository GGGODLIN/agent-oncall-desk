import { readEvents } from './sse'

export async function* readChatText(response: Response) {
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null
    throw new Error(typeof body?.error === 'string' ? body.error : 'Could not reach the model.')
  }
  if (!response.body) throw new Error('The model returned no stream.')

  for await (const { event, data } of readEvents(response.body)) {
    if (event === 'done') return
    if (event === 'error') throw new Error((JSON.parse(data) as { error: string }).error)
    if (event === 'text') yield JSON.parse(data) as string
  }
  throw new Error('The model stream ended early.')
}
