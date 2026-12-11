import { render, screen, within } from '@testing-library/react'
import { Renderer, createStreamingParser, createParser } from '@openuidev/react-lang'
import { deskLibrary, formatTokens } from '../src/desk/library'
import { createDeskTools } from '../src/desk/tools'
import { recordings } from '../src/desk/replay'

const parser = () => createParser(deskLibrary.toJSONSchema(), deskLibrary.root)
// The recorded usage answer picks its own default grouping; tests follow it instead of assuming one.
const initialGroup = (/\$groupBy = "(model|tool)"/.exec(recordings.usage)?.[1] ?? 'model') as 'model' | 'tool'

function renderAnswer(response: string) {
  return render(<Renderer response={response} library={deskLibrary} toolProvider={createDeskTools()} isStreaming={false} />)
}

function chunks(text: string, seed: number) {
  const parts: string[] = []
  let index = 0
  let state = seed
  while (index < text.length) {
    state = (state * 1103515245 + 12345) % 2 ** 31
    const size = 1 + (state % 23)
    parts.push(text.slice(index, index + size))
    index += size
  }
  return parts
}

describe('preset screens rendered from recorded answers', () => {
  test('waiting preset lists waiting sessions, longest wait first, with a count from the query', async () => {
    renderAnswer(recordings.waiting)
    const list = await screen.findByRole('list', { name: /needs you/i })
    const rows = await within(list).findAllByRole('button')
    expect(rows[0]!.textContent).toContain('Review the route preview')
    expect(rows[0]!.textContent).toContain('1h 40m')
    const tools = createDeskTools()
    const waiting = (await tools.list_sessions!({ status: 'waiting' })) as unknown[]
    expect(rows).toHaveLength(waiting.length)
    expect(screen.getByLabelText('Waiting').textContent).toContain(String(waiting.length))
  })

  test('usage preset draws one bar per group with totals from usage_breakdown and offers filter chips', async () => {
    renderAnswer(recordings.usage)
    const bars = await screen.findByRole('list', { name: new RegExp(`tokens by ${initialGroup}`, 'i') })
    const expected = (await createDeskTools().usage_breakdown!({ groupBy: initialGroup })) as {
      buckets: { key: string; totalTokens: number }[]
      total: { totalTokens: number }
    }
    const totalTile = [...document.querySelectorAll('.stat')].find((tile) => /tokens/i.test(tile.textContent ?? ''))
    expect(totalTile?.querySelector('.stat-value')?.textContent).toBe(formatTokens(expected.total.totalTokens))
    const items = within(bars).getAllByRole('listitem')
    expect(items).toHaveLength(expected.buckets.length)
    expected.buckets.forEach((bucket, index) => {
      expect(items[index]!.querySelector('.bar-key')?.textContent).toBe(bucket.key)
      expect(items[index]!.querySelector('.bar-value')?.textContent).toBe(formatTokens(bucket.totalTokens))
    })
    expect(screen.getByRole('group', { name: 'Group by' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Agent' })).toBeTruthy()
  })

  test('limits preset shows quota meters and a callout naming the tightest window', async () => {
    renderAnswer(recordings.limits)
    const meters = await screen.findAllByRole('meter')
    const quotas = (await createDeskTools().quota_status!({})) as { tool: string; window: string; utilization: number }[]
    expect(meters).toHaveLength(quotas.length)
    const tightest = [...quotas].sort((a, b) => b.utilization - a.utilization)[0]!
    expect((await screen.findByRole('note')).textContent).toContain(`${tightest.tool} ${tightest.window}`)
  })

  // Small numbers can legitimately appear as thresholds (">= 85"), so only values that cannot be a coincidence are checked.
  test('recordings never type in the data the tools return', async () => {
    const tools = createDeskTools()
    const usage = (await tools.usage_breakdown!({ groupBy: 'model' })) as {
      buckets: { totalTokens: number }[]
      total: { totalTokens: number }
    }
    const quotas = (await tools.quota_status!({})) as { resetsAt: string }[]
    const waiting = (await tools.list_sessions!({ status: 'waiting' })) as { id: string; title: string }[]
    const dataValues = [
      String(usage.total.totalTokens),
      ...usage.buckets.map((bucket) => String(bucket.totalTokens)),
      ...quotas.map((quota) => quota.resetsAt),
      ...waiting.flatMap((session) => [session.id, session.title]),
    ]
    expect(dataValues.length).toBeGreaterThan(10)
    for (const text of Object.values(recordings)) {
      for (const value of dataValues) expect(text.includes(value), `${value} typed into a recording`).toBe(false)
    }
    expect(`waiting = ${waiting[0]!.title}`.includes(waiting[0]!.title)).toBe(true)
  })

  test('the waiting count follows the query result, not a number typed into the program', async () => {
    const tools = createDeskTools(undefined, { isUserAction: () => true })
    const [first] = (await tools.list_sessions!({ status: 'waiting' })) as { id: string }[]
    await tools.mark_handled!({ id: first!.id })
    const waiting = (await tools.list_sessions!({ status: 'waiting' })) as unknown[]
    render(<Renderer response={recordings.waiting} library={deskLibrary} toolProvider={tools} isStreaming={false} />)
    const rows = await within(await screen.findByRole('list', { name: /needs you/i })).findAllByRole('button')
    expect(rows).toHaveLength(waiting.length)
    expect(screen.getByLabelText('Waiting').querySelector('.stat-value')?.textContent).toBe(String(waiting.length))
  })

  test('a quota row without utilization reads as unknown, not 0%', async () => {
    const tools = { ...createDeskTools(), quota_status: async () => [{ tool: 'codex', window: '7d', resetInMinutes: 60 }] }
    render(<Renderer response={recordings.limits} library={deskLibrary} toolProvider={tools} isStreaming={false} />)
    const meter = await screen.findByRole('meter')
    expect(meter.closest('li')?.textContent).toContain('—')
    expect(meter.closest('li')?.textContent).not.toContain('0%')
  })

  test('a stat tile whose value did not resolve shows a dash instead of a blank', async () => {
    renderAnswer('root = Desk("Usage", [tile])\ntile = StatTile("Tokens used", missing.total, "last 7 days")')
    const tile = await screen.findByLabelText('Tokens used')
    expect(tile.querySelector('.stat-value')?.textContent).toBe('—')
  })

  test.each(Object.keys(recordings))('recording %s parses with zero errors whole and in random chunks', (id) => {
    const text = recordings[id as keyof typeof recordings]
    expect(parser().parse(text).meta.errors).toEqual([])
    for (const seed of [1, 7, 42]) {
      const streaming = createStreamingParser(deskLibrary.toJSONSchema(), deskLibrary.root)
      let last
      for (const part of chunks(text, seed)) last = streaming.push(part)
      expect(last?.meta.errors ?? []).toEqual([])
      expect(last?.root).toBeTruthy()
    }
  })
})
