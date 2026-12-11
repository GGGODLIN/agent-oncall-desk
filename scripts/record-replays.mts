// Records one live answer per preset so the app can replay them without a model key.
// Usage: OPENAI_BASE_URL=... OPENUI_MODEL=... [OPENAI_API_KEY=...] npx tsx scripts/record-replays.mts [waiting|usage|limits ...]
import { writeFileSync } from 'node:fs'
import { createParser } from '@openuidev/react-lang'
import { deskLibrary } from '../src/desk/library.tsx'
import { presets, systemPrompt } from '../src/desk/prompt.ts'

const baseUrl = process.env.OPENAI_BASE_URL
const model = process.env.OPENUI_MODEL
if (!baseUrl || !model) throw new Error('Set OPENAI_BASE_URL and OPENUI_MODEL')

const parser = createParser(deskLibrary.toJSONSchema(), deskLibrary.root)

async function ask(question: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (process.env.OPENAI_API_KEY) headers.authorization = `Bearer ${process.env.OPENAI_API_KEY}`
  const res = await fetch(`${baseUrl!.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      max_tokens: 2000,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: question },
      ],
    }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  return (body.choices?.[0]?.message?.content ?? '').trim()
}

const only = process.argv.slice(2)
for (const preset of presets) {
  if (only.length && !only.includes(preset.id)) continue
  const answer = await ask(preset.question)
  const result = parser.parse(answer)
  const errors = result.meta.errors
  console.log(JSON.stringify({ preset: preset.id, chars: answer.length, errors: errors.map((e) => `${e.code}: ${e.message}`) }))
  // An empty answer parses without errors but would wipe the recording.
  if (errors.length === 0 && answer.length > 0) writeFileSync(new URL(`../src/replays/${preset.id}.oui`, import.meta.url), `${answer}\n`)
}
