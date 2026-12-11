import { z } from 'zod'
import {
  createSeedQuotas, createSeedSessions, createSeedUsageEvents, seedUsageDates,
  DEFAULT_DESK_NOW, STATUSES, TOOLS,
  type DeskSession, type UsageEvent,
} from './seed'

export { DEFAULT_DESK_NOW } from './seed'
export type { AgentTool, DeskSession, QuotaWindow, SessionEvent, SessionStatus } from './seed'

export type ToolProvider = Record<string, (args: Record<string, unknown>) => Promise<unknown>>

export interface DeskStoreOptions {
  now?: Date
}

export interface InvalidArgsError {
  ok: false
  error: { code: 'invalid_args'; message: string; issues: { path: string; message: string }[] }
}

export interface SessionNotFoundError {
  ok: false
  error: { code: 'not_found'; message: string; id: string }
}

export interface UsageTotals {
  inputTokens: number
  outputTokens: number
  totalTokens: number
}

export interface UsageBucket extends UsageTotals {
  key: string
}

export interface UsageBreakdown {
  groupBy: 'model' | 'tool'
  buckets: UsageBucket[]
  total: UsageTotals
}

const toolFilter = z.enum(TOOLS).optional()
const projectFilter = z.string().optional()
const sessionFilters = z.strictObject({ status: z.enum(STATUSES).optional(), tool: toolFilter, project: projectFilter })
const sessionId = z.strictObject({ id: z.string() })
const noArgs = z.strictObject({})
const usageFilters = z.strictObject({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  groupBy: z.enum(['model', 'tool']),
  tool: toolFilter,
  model: z.string().optional(),
  project: projectFilter,
}).refine(({ from, to }) => (from === undefined) === (to === undefined), {
  path: ['to'], message: 'Provide both from and to, or omit both',
}).refine(({ from, to }) => from === undefined || to === undefined || from <= to, {
  path: ['to'], message: 'to must be on or after from',
})

function validatedTool<Args, Result>(schema: z.ZodType<Args>, run: (args: Args) => Result) {
  return async (args: Record<string, unknown>): Promise<Result | InvalidArgsError> => {
    const parsed = schema.safeParse(args)
    if (parsed.success) return run(parsed.data)
    return {
      ok: false,
      error: {
        code: 'invalid_args',
        message: 'Invalid tool arguments',
        issues: parsed.error.issues.map(issue => ({ path: issue.path.map(String).join('.'), message: issue.message })),
      },
    }
  }
}

function notFound(id: string): SessionNotFoundError {
  return { ok: false, error: { code: 'not_found', message: 'Session not found', id } }
}

function copySession(session: DeskSession): DeskSession {
  return { ...session, recentEvents: session.recentEvents.map(event => ({ ...event })) }
}

function emptyTotals(): UsageTotals {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
}

function addUsage(totals: UsageTotals, event: UsageEvent) {
  totals.inputTokens += event.inputTokens
  totals.outputTokens += event.outputTokens
  totals.totalTokens += event.inputTokens + event.outputTokens
}

function summarizeUsage(events: readonly UsageEvent[], filters: z.infer<typeof usageFilters>): UsageBreakdown {
  const { from, to, groupBy, tool, model, project } = filters
  const buckets = new Map<string, UsageBucket>()
  const total = emptyTotals()

  for (const event of events) {
    if ((tool !== undefined && event.tool !== tool) || (model !== undefined && event.model !== model)) continue
    const key = event[groupBy]
    let bucket = buckets.get(key)
    if (bucket === undefined) {
      // Keep the same group labels when a date or project selection has zero usage.
      bucket = { key, ...emptyTotals() }
      buckets.set(key, bucket)
    }
    if ((from !== undefined && event.date < from) || (to !== undefined && event.date > to)) continue
    if (project !== undefined && event.project !== project) continue
    addUsage(bucket, event)
    addUsage(total, event)
  }

  return { groupBy, buckets: [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)), total }
}

export function createDeskStore({ now = new Date(DEFAULT_DESK_NOW) }: DeskStoreOptions = {}) {
  const referenceMs = now.getTime()
  const referenceIso = new Date(referenceMs).toISOString()
  const dates = seedUsageDates(referenceMs)
  const usageEvents = createSeedUsageEvents(dates)
  const quotaWindows = createSeedQuotas(referenceMs)
  const sessions = new Map(createSeedSessions(referenceMs).map(session => [session.id, session]))
  const snoozeArgs = sessionId.extend({
    until: z.iso.datetime({ offset: true }).refine(until => Date.parse(until) > referenceMs, {
      message: `until must be after the store reference time (${referenceIso})`,
    }),
  })

  function updateSession(id: string, decision: Pick<DeskSession, 'status' | 'snoozedUntil' | 'handledAt'>) {
    const session = sessions.get(id)
    if (session === undefined) return notFound(id)
    const updated = { ...session, ...decision, waitingReason: null, waitingSince: null, waitingMinutes: 0 }
    sessions.set(id, updated)
    return copySession(updated)
  }

  const tools = {
    list_sessions: validatedTool(sessionFilters, ({ status, tool, project }) => [...sessions.values()]
      .filter(session => (status === undefined || session.status === status) &&
        (tool === undefined || session.tool === tool) && (project === undefined || session.project === project))
      .sort((a, b) => b.waitingMinutes - a.waitingMinutes || a.id.localeCompare(b.id))
      .map(copySession)),
    get_session: validatedTool(sessionId, ({ id }) => {
      const session = sessions.get(id)
      return session === undefined ? notFound(id) : copySession(session)
    }),
    usage_breakdown: validatedTool(usageFilters, filters => summarizeUsage(usageEvents, filters)),
    quota_status: validatedTool(noArgs, () => quotaWindows.map(window => ({ ...window }))),
    snooze_session: validatedTool(snoozeArgs, ({ id, until }) => updateSession(id, {
      status: 'snoozed', snoozedUntil: new Date(until).toISOString(), handledAt: null,
    })),
    mark_handled: validatedTool(sessionId, ({ id }) => updateSession(id, {
      status: 'handled', snoozedUntil: null, handledAt: referenceIso,
    })),
  } satisfies ToolProvider

  return { tools }
}
