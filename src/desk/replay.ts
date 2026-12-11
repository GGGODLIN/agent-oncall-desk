import waiting from '../replays/waiting.oui?raw'
import usage from '../replays/usage.oui?raw'
import limits from '../replays/limits.oui?raw'
import type { PresetId } from './prompt'

export const recordings: Record<PresetId, string> = { waiting, usage, limits }

// Streams a recorded answer in small pieces so replay exercises the same progressive parser as a live answer.
export async function* replayChunks(text: string, delayMs: number, signal?: AbortSignal) {
  const size = 24
  for (let index = 0; index < text.length; index += size) {
    if (signal?.aborted) return
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
    if (signal?.aborted) return
    yield text.slice(index, index + size)
  }
}
