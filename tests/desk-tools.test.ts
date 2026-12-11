import { runFromClick } from '../src/desk/gesture'
import { createDeskTools } from '../src/desk/tools'

// Calls the mutation tools directly, as if a person had clicked the button.
const clicked = { isUserAction: () => true }

describe('desk tool adapter (what the Renderer calls)', () => {
  test('ignores arguments the tool does not declare, so a model-added key cannot blank a screen', async () => {
    const tools = createDeskTools()
    const plain = (await tools.usage_breakdown!({ groupBy: 'tool' })) as { total: { totalTokens: number } }
    const withExtras = (await tools.usage_breakdown!({ groupBy: 'tool', days: 7, range: '7d' })) as { total: { totalTokens: number } }
    expect(plain.total.totalTokens).toBeGreaterThan(0)
    expect(withExtras).toEqual(plain)
    const sessions = (await tools.list_sessions!({ status: 'waiting', limit: 10 })) as { status: string }[]
    expect(sessions.length).toBeGreaterThan(0)
    expect(sessions.every((session) => session.status === 'waiting')).toBe(true)
  })

  // A live answer once named the wrong "tightest" window; handing rows over pre-sorted removes the model's sort step.
  test('quota windows come riskiest first, so the first row is the tightest window', async () => {
    const rows = (await createDeskTools().quota_status!({})) as { tool: string; window: string; utilization: number }[]
    expect(rows.length).toBeGreaterThan(1)
    const max = Math.max(...rows.map((row) => row.utilization))
    expect(rows[0]!.utilization).toBe(max)
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.utilization).toBeGreaterThanOrEqual(rows[i]!.utilization)
  })

  test('passes date and model filters through to the store', async () => {
    const tools = createDeskTools()
    const week = (await tools.usage_breakdown!({ groupBy: 'model' })) as { total: { totalTokens: number } }
    const oneDayOneModel = (await tools.usage_breakdown!({ groupBy: 'model', from: '2026-12-18', to: '2026-12-18', model: 'demo-claude-swift' })) as {
      buckets: { key: string; totalTokens: number }[]
      total: { totalTokens: number }
    }
    expect(oneDayOneModel.buckets.map((bucket) => bucket.key)).toEqual(['demo-claude-swift'])
    expect(oneDayOneModel.total.totalTokens).toBeGreaterThan(0)
    expect(oneDayOneModel.total.totalTokens).toBeLessThan(week.total.totalTokens)
  })

  test('snooze accepts numeric strings and caps absurd lengths instead of failing', async () => {
    const tools = createDeskTools(new Date('2026-12-18T09:00:00.000Z'), clicked)
    const [a, b] = (await tools.list_sessions!({ status: 'waiting' })) as { id: string }[]
    expect(await tools.snooze_session!({ id: a!.id, minutes: '45' })).toMatchObject({ snoozedUntil: '2026-12-18T09:45:00.000Z' })
    expect(await tools.snooze_session!({ id: b!.id, minutes: 999999999999 })).toMatchObject({ status: 'snoozed', snoozedUntil: '2026-12-25T09:00:00.000Z' })
  })

  test('treats "all", empty and null filters as no filter', async () => {
    const tools = createDeskTools()
    const everything = (await tools.list_sessions!({})) as unknown[]
    expect(await tools.list_sessions!({ tool: 'all', status: '', project: null })).toEqual(everything)
  })

  test('snoozes by minutes on the desk clock and the session leaves the waiting list', async () => {
    const tools = createDeskTools(new Date('2026-12-18T09:00:00.000Z'), clicked)
    const [first] = (await tools.list_sessions!({ status: 'waiting' })) as { id: string }[]
    const snoozed = (await tools.snooze_session!({ id: first!.id, minutes: 45 })) as { status: string; snoozedUntil: string }
    expect(snoozed).toMatchObject({ status: 'snoozed', snoozedUntil: '2026-12-18T09:45:00.000Z' })
    const waiting = (await tools.list_sessions!({ status: 'waiting' })) as { id: string }[]
    expect(waiting.map((session) => session.id)).not.toContain(first!.id)
    expect(waiting.length).toBeGreaterThan(0)
  })

  test('mutation tools refuse to run unless a click is in progress, so a model-written Query cannot change the desk', async () => {
    const tools = createDeskTools()
    const [first] = (await tools.list_sessions!({ status: 'waiting' })) as { id: string }[]
    await expect(tools.mark_handled!({ id: first!.id })).rejects.toThrow(/button/)
    await expect(tools.snooze_session!({ id: first!.id })).rejects.toThrow(/button/)
    expect(await tools.get_session!({ id: first!.id })).toMatchObject({ status: 'waiting' })
    await runFromClick(async () => {
      await expect(tools.mark_handled!({ id: first!.id })).resolves.toMatchObject({ status: 'handled' })
    })
  })
})
