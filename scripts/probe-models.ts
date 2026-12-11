import { writeFile } from 'node:fs/promises'
import { createParser } from '@openuidev/react-lang'
import { createApp } from '../server/app'
import { readChatText } from '../src/chat'
import { library, messages } from '../src/library'

const baseUrl = process.env.OPENAI_BASE_URL ?? 'http://127.0.0.1:8000/v1'
const args = process.argv.slice(2)
const record = args.includes('--record')
const requestedModels = args.filter((arg) => arg !== '--record')
const models = requestedModels.length ? requestedModels : [
  'group/groq-qwen-3.8-27b',
  'amd-tokenlab/DeepSeek-V4.1-Flash',
  'codex-free/gpt-5.6-luna',
  'group/glm53-pool',
]
if (models.some((model) => /claude|opus|sonnet|haiku|fable/i.test(model))) {
  throw new Error('Use only eligible model IDs for this probe.')
}

async function probe(model: string) {
  const parser = createParser(library.toJSONSchema(), library.root)
  const app = createApp({ baseUrl, model })
  const start = performance.now()
  const elapsed = () => Math.round((performance.now() - start) * 10) / 10
  let output = ''
  let firstRootMs: number | null = null
  let firstComponentMs: number | null = null
  const chunksMs: number[] = []
  let failure: string | null = null

  try {
    const response = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages }),
    })
    for await (const chunk of readChatText(response)) {
      const at = elapsed()
      chunksMs.push(at)
      output += chunk
      if (firstComponentMs !== null) continue
      const root = parser.parse(output).root
      if (!root) continue
      firstRootMs ??= at
      const children = root.props.children
      if (Array.isArray(children) && children.some((node) =>
        node?.type === 'element' && node.typeName === 'StatTile' && !node.partial &&
        typeof node.props.label === 'string' && typeof node.props.value === 'number')) {
        firstComponentMs = at
      }
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : 'Probe failed.'
  }

  const totalMs = elapsed()
  const parsed = output ? parser.parse(output) : null
  const parseErrors = parsed?.meta.errors.length ?? null
  const ok = !failure && parseErrors === 0 && !parsed?.meta.incomplete &&
    firstComponentMs !== null && firstComponentMs < totalMs
  const result = { model, ok, parseErrors, totalMs, firstRootMs, firstComponentMs, chunksMs, failure }
  console.log(JSON.stringify(result))
  return { ...result, output }
}

const results = []
for (const model of models) results.push(await probe(model))
const chosen = results.filter((result) => result.ok).sort((a, b) => a.totalMs - b.totalMs)[0]
if (!chosen) {
  process.exitCode = 1
} else if (record) {
  await writeFile(new URL('../tests/fixtures/probe-live.oui', import.meta.url), chosen.output)
  await writeFile(new URL('../tests/fixtures/probe-live.model.txt', import.meta.url), `${chosen.model}\n`)
}
