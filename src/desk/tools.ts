import { createDeskStore, DEFAULT_DESK_NOW } from '../data'
import { clickInProgress } from './gesture'

export type DeskToolProvider = Record<string, (args: Record<string, unknown>) => Promise<unknown>>

const DEFAULT_SNOOZE_MINUTES = 30
const MAX_SNOOZE_MINUTES = 7 * 24 * 60

// Model-written arguments carry placeholders for "no filter" and sometimes extra keys the store would reject
// wholesale; keep only declared arguments that hold a real value so one stray key cannot blank a screen.
function cleanArgs(args: Record<string, unknown>, declared: readonly string[]) {
  return Object.fromEntries(
    Object.entries(args ?? {}).filter(
      ([key, value]) => declared.includes(key) && value !== null && value !== undefined && value !== '' && value !== 'all',
    ),
  )
}

const declaredArgs = (name: string) => Object.keys(deskToolSpecs.find((spec) => spec.name === name)?.inputSchema.properties ?? {})

type StoreFailure = { ok: false; error: { message: string } }
const isFailure = (result: unknown): result is StoreFailure =>
  typeof result === 'object' && result !== null && (result as { ok?: unknown }).ok === false

// The store reports failures as values; the Renderer only shows its error-and-retry UI for thrown errors.
async function orThrow(result: Promise<unknown>) {
  const value = await result
  if (isFailure(value)) throw new Error(value.error.message)
  return value
}

type DeskToolOptions = { isUserAction?: () => boolean }

export function createDeskTools(now: Date = new Date(DEFAULT_DESK_NOW), { isUserAction = clickInProgress }: DeskToolOptions = {}): DeskToolProvider {
  const { tools } = createDeskStore({ now })
  const wrapped: DeskToolProvider = {}
  for (const [name, run] of Object.entries(tools)) {
    const declared = declaredArgs(name)
    wrapped[name] = (args) => orThrow(run(cleanArgs(args, declared)))
  }
  // Nothing selected (or a stale id) is the normal empty state of a detail panel, not a failure.
  wrapped.get_session = async (args) => {
    const { id } = cleanArgs(args, declaredArgs('get_session'))
    if (typeof id !== 'string') return null
    const session = await tools.get_session({ id })
    return isFailure(session) ? null : session
  }
  // The model cannot know the desk's synthetic clock, so it asks for minutes and the adapter computes the time.
  wrapped.snooze_session = (args) => {
    const { id, minutes } = cleanArgs(args, declaredArgs('snooze_session'))
    const asked = typeof minutes === 'string' ? Number(minutes) : minutes
    const span =
      typeof asked === 'number' && Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_SNOOZE_MINUTES) : DEFAULT_SNOOZE_MINUTES
    const until = new Date(now.getTime() + span * 60_000).toISOString()
    return orThrow(tools.snooze_session({ id, until }))
  }
  // Models pick "the tightest window" unreliably when they have to sort; hand rows over riskiest first.
  wrapped.quota_status = async () => {
    const rows = (await orThrow(tools.quota_status({}))) as { utilization: number }[]
    return [...rows].sort((a, b) => b.utilization - a.utilization)
  }
  for (const name of MUTATION_TOOLS) {
    const run = wrapped[name]!
    wrapped[name] = async (args) => {
      if (!isUserAction()) throw new Error(`${name} only runs from a button click.`)
      return run(args)
    }
  }
  return wrapped
}

const MUTATION_TOOLS = ['snooze_session', 'mark_handled'] as const

const str = (description: string) => ({ type: 'string', description })
// The adapter drops these values (cleanArgs), so the contract the model reads must say so.
const filter = (description: string) => str(`${description}; omit it, or pass "all", "" or null, for no filter`)
const object = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required })

export const deskToolSpecs = [
  {
    name: 'list_sessions',
    description:
      'Agent sessions as an array of rows {id, tool, project, title, status, waitingReason, waitingMinutes}, sorted by waitingMinutes descending.',
    inputSchema: object({
      status: filter('"waiting" | "running" | "done" | "snoozed" | "handled"'),
      tool: filter('"claude-code" | "codex" | "pi"'),
      project: filter('project name'),
    }),
    outputSchema: { type: 'array' },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_session',
    description:
      'One session {id, tool, project, title, status, waitingReason, waitingMinutes, recentEvents: [{at, summary}]}. Returns {ok: false, error} for an unknown id.',
    inputSchema: object({ id: str('session id from list_sessions') }, ['id']),
    outputSchema: { type: 'object' },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'usage_breakdown',
    description:
      'Token usage over the last 7 days: {groupBy, buckets: [{key, inputTokens, outputTokens, totalTokens}], total: {inputTokens, outputTokens, totalTokens}}.',
    inputSchema: object(
      {
        groupBy: str('"model" | "tool"'),
        tool: filter('"claude-code" | "codex" | "pi"'),
        model: filter('model key from a previous usage_breakdown by model'),
        project: filter('project name'),
        from: str('YYYY-MM-DD, inclusive; give both from and to or neither (default: last 7 days)'),
        to: str('YYYY-MM-DD, inclusive'),
      },
      ['groupBy'],
    ),
    outputSchema: { type: 'object' },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'quota_status',
    description:
      'Quota windows as an array of rows {tool, window ("5h" | "7d"), utilization (percent 0-100), resetInMinutes, resetsAt}, sorted riskiest first: @First(rows) is the tightest window.',
    inputSchema: object({}),
    outputSchema: { type: 'array' },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'snooze_session',
    description: 'Snoozes a waiting session so it leaves the waiting list.',
    inputSchema: object({ id: str('session id'), minutes: { type: 'number', description: 'snooze length, default 30' } }, ['id']),
    outputSchema: { type: 'object' },
  },
  {
    name: 'mark_handled',
    description: 'Marks a waiting session handled so it leaves the waiting list.',
    inputSchema: object({ id: str('session id') }, ['id']),
    outputSchema: { type: 'object' },
  },
]
