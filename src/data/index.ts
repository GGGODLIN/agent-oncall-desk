import { z } from 'zod'
import {
  createSeedQuotas, createSeedSessions, createSeedUsageEvents, seedUsageDates,
  DEFAULT_DESK_NOW, PROJECTS, STATUSES, TOOLS,
  type DeskSession, type UsageEvent,
} from './seed'

export { DEFAULT_DESK_NOW } from './seed'
export type { AgentTool, DeskSession, QuotaWindow, SessionEvent, SessionStatus } from './seed'

export type ToolProvider = Record<string, (args: Record<string, unknown>) => Promise<unknown>>

export interface DeskStoreOptions {
  now?: Date
}

export type DeskStore = ReturnType<typeof createDeskStore>
export type DeskToolName = keyof DeskStore['tools']

export interface ToolDescriptor {
  name: DeskToolName
  kind: 'query' | 'mutation'
  description: string
  arguments: string
}

export interface InvalidArgsError {
  ok: false
  error: { code: 'invalid_args'; message: string; issues: { path: string; message: string }[] }
}

export interface SessionNotFoundError {
  ok: false
  error: { code: 'not_found'; message: string; id: string }
}

export type DeskToolError = InvalidArgsError | SessionNotFoundError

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

const label = z.string().trim().min(1)
const toolFilter = z.enum(TOOLS).optional()
const projectFilter = label.optional()
const sessionFilters = z.strictObject({ status: z.enum(STATUSES).optional(), tool: toolFilter, project: projectFilter })
const sessionId = z.strictObject({ id: label })
const quotaFilters = z.strictObject({ tool: toolFilter })
const usageFilters = z.strictObject({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  groupBy: z.enum(['model', 'tool']),
  tool: toolFilter,
  model: label.optional(),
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
    quota_status: validatedTool(quotaFilters, ({ tool }) => quotaWindows
      .filter(window => tool === undefined || window.tool === tool)
      .map(window => ({ ...window }))),
    snooze_session: validatedTool(snoozeArgs, ({ id, until }) => updateSession(id, {
      status: 'snoozed', snoozedUntil: new Date(until).toISOString(), handledAt: null,
    })),
    mark_handled: validatedTool(sessionId, ({ id }) => updateSession(id, {
      status: 'handled', snoozedUntil: null, handledAt: referenceIso,
    })),
  } satisfies ToolProvider

  const toolDescriptors: ToolDescriptor[] = [
    {
      name: 'list_sessions', kind: 'query', description: 'Return session rows sorted by waitingMinutes descending, then id.',
      arguments: `Optional exact filters: status (${STATUSES.join(', ')}), tool (${TOOLS.join(', ')}), project (${PROJECTS.join(', ')}).`,
    },
    {
      name: 'get_session', kind: 'query', description: 'Return a session with its waiting reason, timestamps and recentEvents.',
      arguments: 'Required: id (a session id from list_sessions).',
    },
    {
      name: 'usage_breakdown', kind: 'query',
      description: 'Return buckets keyed by model or tool and totals for inputTokens, outputTokens and totalTokens.',
      arguments: `Required: groupBy (model or tool). Optional: from and to (inclusive UTC YYYY-MM-DD dates, both or neither, default ${dates[0]} through ${dates[6]}), tool, model, project. Known groups matching tool/model filters have zero values when no events match.`,
    },
    {
      name: 'quota_status', kind: 'query', description: 'Return synthetic quota windows with utilization percent and reset times.',
      arguments: `Optional: tool (${TOOLS.join(', ')}).`,
    },
    {
      name: 'snooze_session', kind: 'mutation', description: 'Set a session to snoozed and remove it from the waiting list.',
      arguments: `Required: id (session id), until (ISO 8601 timestamp with timezone, after ${referenceIso}).`,
    },
    {
      name: 'mark_handled', kind: 'mutation', description: 'Set a session to handled and remove it from the waiting list.',
      arguments: 'Required: id (session id).',
    },
  ]

  return { tools, toolDescriptors }
}
