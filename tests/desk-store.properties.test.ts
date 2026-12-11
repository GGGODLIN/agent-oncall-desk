import fc from 'fast-check'
import {
  createDeskStore, type DeskSession, type SessionStatus, type UsageBreakdown, type UsageTotals,
} from '../src/data'
import { createSeedSessions, createSeedUsageEvents } from '../src/data/seed'

const now = new Date('2026-12-18T09:00:00.000Z')
const seedDates = [
  '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18',
]
const rawUsage = createSeedUsageEvents(seedDates)
const seededSessions = createSeedSessions(now.getTime())
const sessionIds = seededSessions.map(session => session.id)
const tools = fc.constantFrom('claude-code', 'codex', 'pi')
const models = fc.constantFrom(...new Set(rawUsage.map(event => event.model)))
const projects = fc.constantFrom('copper-kite', 'paper-orbit', 'moss-lantern', 'glass-fern', 'empty-orchard')
const statuses = fc.constantFrom<SessionStatus>('waiting', 'running', 'done', 'snoozed', 'handled')
const options = { numRuns: 120, seed: 20261218 }

type UsageFilters = { tool?: string; model?: string; project?: string }
type UsageArgs = UsageFilters & { from: string; to: string; groupBy: UsageBreakdown['groupBy'] }
type SessionFilters = { status?: SessionStatus; tool?: string; project?: string }

function equalJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function usageMatchesOracle(result: UsageBreakdown, args: UsageArgs): boolean {
  const { from, to, groupBy, project, tool, model } = args
  const eligible = rawUsage.filter(event => (!tool || event.tool === tool) && (!model || event.model === model))
  const start = Date.parse(from)
  const end = Date.parse(to)
  const matching = eligible.filter(event => {
    const day = Date.parse(event.date)
    return day >= start && day <= end && (!project || event.project === project)
  })
  let inputTokens = 0
  let outputTokens = 0
  for (const event of matching) {
    inputTokens += event.inputTokens
    outputTokens += event.outputTokens
  }
  const totalTokens = inputTokens + outputTokens
  const { total, buckets } = result
  if (result.groupBy !== groupBy || total.inputTokens !== inputTokens ||
      total.outputTokens !== outputTokens || total.totalTokens !== totalTokens) return false
  if (buckets.reduce((sum, bucket) => sum + bucket.totalTokens, 0) !== totalTokens) return false

  const expectedKeys = [...new Set(eligible.map(event => event[groupBy]))].sort()
  if (!equalJson(buckets.map(bucket => bucket.key), expectedKeys)) return false
  return buckets.every(bucket => {
    const group = matching.filter(event => event[groupBy] === bucket.key)
    const input = group.reduce((sum, event) => sum + event.inputTokens, 0)
    const output = group.reduce((sum, event) => sum + event.outputTokens, 0)
    return bucket.inputTokens === input && bucket.outputTokens === output && bucket.totalTokens === input + output
  })
}

function idempotenceHolds(once: unknown, twice: unknown, afterOnce: unknown, afterTwice: unknown): boolean {
  return equalJson(once, twice) && equalJson(afterOnce, afterTwice)
}

function listMatchesOracle(actual: DeskSession[], state: DeskSession[], filters: SessionFilters): boolean {
  const expected = state.filter(session => Object.entries(filters).every(([key, value]) =>
    value === undefined || session[key as keyof SessionFilters] === value,
  )).sort((a, b) => {
    const aWait = a.waitingSince === null ? 0 : now.getTime() - Date.parse(a.waitingSince)
    const bWait = b.waitingSince === null ? 0 : now.getTime() - Date.parse(b.waitingSince)
    if (aWait !== bWait) return bWait - aWait
    return a.id < b.id ? -1 : Number(a.id > b.id)
  })
  const project = ({ id, tool, project, status, waitingMinutes }: DeskSession) => ({ id, tool, project, status, waitingMinutes })
  return equalJson(actual.map(project), expected.map(project))
}

const indexInSeed = fc.integer({ min: 0, max: 6 })
const beforeSeed = fc.integer({ min: -30, max: -1 })
const afterSeed = fc.integer({ min: 7, max: 36 })
const ranges = [
  ['inside', fc.tuple(indexInSeed, indexInSeed)],
  ['partly outside', fc.oneof(fc.tuple(beforeSeed, indexInSeed), fc.tuple(indexInSeed, afterSeed), fc.tuple(beforeSeed, afterSeed))],
  ['fully outside', fc.oneof(fc.tuple(beforeSeed, beforeSeed), fc.tuple(afterSeed, afterSeed))],
] as const

function utcDay(offset: number) {
  return new Date(Date.UTC(2026, 11, 12 + offset)).toISOString().slice(0, 10)
}

const fullUsageFilters = fc.record({ tool: tools, model: models, project: projects })
const partialUsageFilters = fc.record({ tool: tools, model: models, project: projects }, { requiredKeys: [] })
const listFilters = fc.record({ status: statuses, tool: tools, project: projects }, { requiredKeys: [] })
const snoozeTime = fc.integer({ min: 1, max: 10_080 }).map(minutes =>
  new Date(now.getTime() + minutes * 60_000).toISOString(),
)

const changes = fc.record({
  id: fc.constantFrom(...sessionIds, 'desk-missing'),
  action: fc.constantFrom('snooze_session', 'mark_handled'),
  until: snoozeTime,
  filters: listFilters,
})

describe('Safety property guardians', () => {
  test.each(ranges)('P1 conservation for ranges %s the seed (120 runs)', async (_label, range) => {
    const { tools } = createDeskStore({ now })
    await fc.assert(fc.asyncProperty(range, partialUsageFilters, fullUsageFilters, async ([a, b], partial, full) => {
      const from = utcDay(Math.min(a, b))
      const to = utcDay(Math.max(a, b))
      for (const groupBy of ['tool', 'model'] as const) {
        for (const filters of [{}, partial, full]) {
          const args = { from, to, groupBy, ...filters }
          const result = await tools.usage_breakdown(args)
          if ('error' in result || !usageMatchesOracle(result, args)) return false
        }
      }
      return true
    }), options)
  })

  test('P2 idempotence for both mutations (120 runs)', async () => {
    await fc.assert(fc.asyncProperty(fc.constantFrom(...sessionIds), snoozeTime, async (id, until) => {
      const { tools } = createDeskStore({ now })
      for (const [action, args, status] of [
        ['snooze_session', { id, until }, 'snoozed'],
        ['mark_handled', { id }, 'handled'],
      ] as const) {
        const once = await tools[action](args)
        const afterOnce = await tools.list_sessions({})
        const twice = await tools[action](args)
        const afterTwice = await tools.list_sessions({})
        if ('error' in once || once.id !== id || once.status !== status) return false
        if (!Array.isArray(afterOnce) || !Array.isArray(afterTwice)) return false
        const stored = afterOnce.find(session => session.id === id)
        if (!equalJson(stored, once) || !idempotenceHolds(once, twice, afterOnce, afterTwice)) return false
      }
      return true
    }), options)
  })

  test('P3 sound, complete and ordered session filters after every action (120 runs)', async () => {
    await fc.assert(fc.asyncProperty(listFilters, fc.array(changes, { minLength: 1, maxLength: 12 }), async (initialFilters, actions) => {
      const { tools } = createDeskStore({ now })
      let state = seededSessions
      const initial = await tools.list_sessions(initialFilters)
      if (!Array.isArray(initial) || !listMatchesOracle(initial, state, initialFilters)) return false

      for (const { id, action, until, filters } of actions) {
        const snoozed = action === 'snooze_session'
        const result = snoozed ? await tools.snooze_session({ id, until }) : await tools.mark_handled({ id })
        const status = snoozed ? 'snoozed' : 'handled'
        if (id === 'desk-missing') {
          if (!('error' in result) || result.error.code !== 'not_found' || result.error.id !== id) return false
        } else {
          if ('error' in result || result.id !== id || result.status !== status) return false
          state = state.map(session => session.id === id ? {
            ...session, status, waitingSince: null, waitingMinutes: 0,
          } : session)
        }
        for (const selection of [{}, { status: 'waiting' } as const, filters]) {
          const actual = await tools.list_sessions(selection)
          if (!Array.isArray(actual) || !listMatchesOracle(actual, state, selection)) return false
        }
      }
      return true
    }), options)
  })
})

describe('Oracle calibration with test-local faults', () => {
  test('P1 rejects lost usage and usage assigned to the wrong bucket', () => {
    const { date, tool, model, project, inputTokens, outputTokens } = rawUsage[0]!
    const args = { from: date, to: date, groupBy: 'model', tool, model, project } as const
    const total: UsageTotals = { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens }
    const good = { groupBy: args.groupBy, total, buckets: [{ key: model, ...total }] }
    expect(usageMatchesOracle(good, args)).toBe(true)
    expect(usageMatchesOracle({ ...good, buckets: [] }, args)).toBe(false)
    expect(usageMatchesOracle({ ...good, buckets: [{ key: 'wrong-model', ...total }] }, args)).toBe(false)
  })

  test('P2 rejects response drift and drift confined to the stored session', () => {
    const id = 'desk-01'
    const once = { id, status: 'snoozed', snoozedUntil: '2026-12-18T09:30:00.000Z' }
    const drift = { ...once, snoozedUntil: '2026-12-18T09:31:00.000Z' }
    expect(idempotenceHolds(once, { ...once }, [once], [{ ...once }])).toBe(true)
    expect(idempotenceHolds(once, drift, [once], [once])).toBe(false)
    expect(idempotenceHolds(once, once, [once], [drift])).toBe(false)
  })

  test('P3 rejects a missing waiting row, an extra row and reversed tie order', () => {
    const first = seededSessions.find(session => session.id === 'desk-01')!
    const tie = seededSessions.find(session => session.id === 'desk-03')!
    const snoozed: DeskSession = { ...first, id: 'desk-02', status: 'snoozed', waitingSince: null, waitingMinutes: 0 }
    const state = [tie, snoozed, first]
    const filters = { status: 'waiting' } as const
    expect(listMatchesOracle([first, tie], state, filters)).toBe(true)
    expect(listMatchesOracle([first], state, filters)).toBe(false)
    expect(listMatchesOracle([first, tie, snoozed], state, filters)).toBe(false)
    expect(listMatchesOracle([tie, first], state, filters)).toBe(false)
  })
})
