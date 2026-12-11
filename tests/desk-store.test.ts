import type { RendererProps } from '@openuidev/react-lang'
import { createDeskStore } from '../src/data'

const until = '2026-12-18T09:30:00.000Z'
const session = {
  id: 'desk-01',
  tool: 'claude-code',
  project: 'copper-kite',
  title: 'Review the route preview',
  status: 'waiting',
  waitingReason: 'Needs a choice between two route labels',
  waitingSince: '2026-12-18T07:20:00.000Z',
  lastActivityAt: '2026-12-18T07:20:00.000Z',
  waitingMinutes: 100,
  recentEvents: [
    { at: '2026-12-18T07:15:00.000Z', summary: 'Prepared the route preview' },
    { at: '2026-12-18T07:20:00.000Z', summary: 'Needs a choice between two route labels' },
  ],
  snoozedUntil: null,
  handledAt: null,
}

const zero = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }

describe('Concrete capability examples', () => {
  test('describes each Renderer tool with its query or mutation kind and arguments', () => {
    const { tools, toolDescriptors } = createDeskStore() satisfies { tools: RendererProps['toolProvider'] }
    expect(Object.keys(tools)).toEqual(toolDescriptors.map(descriptor => descriptor.name))
    const expected = [
      ['list_sessions', 'query', 'status'],
      ['get_session', 'query', 'id'],
      ['usage_breakdown', 'query', 'groupBy'],
      ['quota_status', 'query', 'tool'],
      ['snooze_session', 'mutation', 'until'],
      ['mark_handled', 'mutation', 'id'],
    ] as const
    expect(toolDescriptors).toEqual(expected.map(([name, kind, argument]) => expect.objectContaining({
      name, kind, description: expect.stringMatching(/^[^\n]+$/), arguments: expect.stringContaining(argument),
    })))
  })

  test('lists waiting sessions by wait duration, then id, and opens their details', async () => {
    const { tools } = createDeskStore()
    expect(await tools.list_sessions({ status: 'waiting' })).toEqual([
      session,
      expect.objectContaining({ id: 'desk-03', tool: 'codex', waitingMinutes: 100 }),
      expect.objectContaining({ id: 'desk-06', tool: 'pi', waitingMinutes: 60 }),
      expect.objectContaining({ id: 'desk-08', tool: 'codex', waitingMinutes: 25 }),
      expect.objectContaining({ id: 'desk-10', tool: 'claude-code', waitingMinutes: 5 }),
    ])
    expect(await tools.get_session({ id: 'desk-01' })).toEqual(session)
  })

  test('uses combined list filters, and returns an empty list for a nonmatch', async () => {
    const { tools } = createDeskStore()
    const filters = { status: 'waiting', tool: 'claude-code', project: 'copper-kite' }
    expect(await tools.list_sessions(filters)).toEqual([session])
    expect(await tools.list_sessions({ ...filters, project: 'empty-orchard' })).toEqual([])
  })

  test('adds a single inclusive UTC day of usage under all three filters', async () => {
    const { tools } = createDeskStore()
    const total = { inputTokens: 4600, outputTokens: 860, totalTokens: 5460 }
    expect(await tools.usage_breakdown({
      from: '2026-12-18', to: '2026-12-18', groupBy: 'model',
      tool: 'claude-code', model: 'demo-claude-swift', project: 'moss-lantern',
    })).toEqual({
      groupBy: 'model', buckets: [{ key: 'demo-claude-swift', ...total }], total,
    })
  })

  test('returns named zero buckets when the range contains no usage', async () => {
    const { tools } = createDeskStore()
    expect(await tools.usage_breakdown({
      from: '2026-12-01', to: '2026-12-02', groupBy: 'tool',
    })).toEqual({
      groupBy: 'tool',
      buckets: ['claude-code', 'codex', 'pi'].map(key => ({ key, ...zero })),
      total: zero,
    })
  })

  test('gives synthetic quota utilization and reset times relative to the injected clock', async () => {
    const { tools } = createDeskStore({ now: new Date('2027-01-02T12:00:00Z') })
    expect(await tools.quota_status({ tool: 'codex' })).toEqual([
      { tool: 'codex', window: '5h', utilization: 71, resetsAt: '2027-01-02T13:25:00.000Z', resetInMinutes: 85 },
      { tool: 'codex', window: '7d', utilization: 92, resetsAt: '2027-01-04T00:00:00.000Z', resetInMinutes: 2160 },
    ])
  })

  test('returns typed not-found from every tool that takes a session id', async () => {
    const { tools } = createDeskStore()
    const id = 'desk-missing'
    const expected = { ok: false, error: { code: 'not_found', message: 'Session not found', id } }
    expect(await tools.get_session({ id })).toEqual(expected)
    expect(await tools.snooze_session({ id, until })).toEqual(expected)
    expect(await tools.mark_handled({ id })).toEqual(expected)
  })

  test('returns typed invalid arguments at each provider entry point', async () => {
    const { tools } = createDeskStore()
    const invalidArgs = expect.objectContaining({
      ok: false, error: expect.objectContaining({ code: 'invalid_args' }),
    })
    expect(await tools.list_sessions({ status: [] })).toEqual(invalidArgs)
    expect(await tools.get_session({ id: 42 })).toEqual(invalidArgs)
    expect(await tools.usage_breakdown({ from: '2026-12-19', to: '2026-12-18', groupBy: 'model' })).toEqual(invalidArgs)
    expect(await tools.usage_breakdown({ from: '2026-12-18', groupBy: 'model' })).toEqual(invalidArgs)
    expect(await tools.usage_breakdown({ from: '2026-02-30', to: '2026-03-01', groupBy: 'tool' })).toEqual(invalidArgs)
    expect(await tools.quota_status({ tool: 'unlisted' })).toEqual(invalidArgs)
    expect(await tools.snooze_session({ id: session.id, until: 'tomorrow' })).toEqual(invalidArgs)
    expect(await tools.snooze_session({ id: session.id, until: '2026-12-18T09:00:00Z' })).toEqual(invalidArgs)
    expect(await tools.mark_handled({ id: session.id, status: 'done' })).toEqual(invalidArgs)
    expect(await tools.get_session({ id: session.id })).toEqual(session)
  })

  test('snoozes and handles sessions, removes them from waiting, and resets per instance', async () => {
    const { tools } = createDeskStore()
    const waiting = await tools.list_sessions({ status: 'waiting' })
    expect(waiting).toEqual(expect.arrayContaining([
      session, expect.objectContaining({ id: 'desk-03', status: 'waiting' }),
    ]))

    const snoozed = {
      ...session, status: 'snoozed', waitingReason: null, waitingSince: null,
      waitingMinutes: 0, snoozedUntil: until,
    }
    expect(await tools.snooze_session({ id: session.id, until: '2026-12-18T17:30:00+08:00' })).toEqual(snoozed)
    expect(await tools.get_session({ id: session.id })).toEqual(snoozed)
    const handled = expect.objectContaining({
      id: 'desk-03', tool: 'codex', status: 'handled', handledAt: '2026-12-18T09:00:00.000Z', waitingMinutes: 0,
    })
    expect(await tools.mark_handled({ id: 'desk-03' })).toEqual(handled)
    expect(await tools.get_session({ id: 'desk-03' })).toEqual(handled)
    expect(await tools.list_sessions({ status: 'waiting' })).toEqual([
      expect.objectContaining({ id: 'desk-06', status: 'waiting', waitingMinutes: 60 }),
      expect.objectContaining({ id: 'desk-08', status: 'waiting', waitingMinutes: 25 }),
      expect.objectContaining({ id: 'desk-10', status: 'waiting', waitingMinutes: 5 }),
    ])
    expect(await createDeskStore().tools.list_sessions({ status: 'waiting' })).toEqual(waiting)
  })

  test('uses explicit synthetic session ids, projects and titles across the three tools', async () => {
    const { tools } = createDeskStore()
    expect(await tools.list_sessions({})).toEqual([
      ['desk-01', 'claude-code', 'copper-kite', 'Review the route preview'],
      ['desk-03', 'codex', 'paper-orbit', 'Choose a diagram legend'],
      ['desk-06', 'pi', 'moss-lantern', 'Approve the tag labels'],
      ['desk-08', 'codex', 'glass-fern', 'Pick a refresh policy'],
      ['desk-10', 'claude-code', 'paper-orbit', 'Choose an export format'],
      ['desk-02', 'claude-code', 'glass-fern', 'Check the search index'],
      ['desk-04', 'codex', 'copper-kite', 'Validate the route cache'],
      ['desk-05', 'pi', 'paper-orbit', 'Draft a chart palette'],
      ['desk-07', 'claude-code', 'moss-lantern', 'Polish the empty state'],
      ['desk-09', 'pi', 'copper-kite', 'Run the route checks'],
      ['desk-11', 'codex', 'moss-lantern', 'Check the label importer'],
      ['desk-12', 'pi', 'glass-fern', 'Sketch the filter chips'],
    ].map(([id, tool, project, title]) => expect.objectContaining({ id, tool, project, title })))
  })
})
