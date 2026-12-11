import {
  action,
  createLibrary,
  defineComponent,
  reactive,
  useIsStreaming,
  useStateField,
  useTriggerAction,
  type ActionPlan,
} from '@openuidev/react-lang'
import { runFromClick } from './gesture'
import { z } from 'zod/v4'

type Row = Record<string, unknown>

const asRows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((row): row is Row => typeof row === 'object' && row !== null) : []
const text = (value: unknown, fallback = '') => (typeof value === 'string' || typeof value === 'number' ? String(value) : fallback)
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function formatMinutes(minutes: number) {
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`
  return `${Math.round(hours / 24)}d`
}

export function formatTokens(tokens: number) {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`
  return String(tokens)
}

const toneSchema = z.enum(['neutral', 'good', 'warn', 'alert'])

const Desk = defineComponent({
  name: 'Desk',
  description: 'Root of every answer. title says what the screen answers; children are stacked top to bottom.',
  props: z.object({ title: z.string(), children: z.array(z.any()) }),
  component: ({ props, renderNode }) => (
    <section className="desk" aria-label={text(props.title, 'Answer')}>
      <h2 className="desk-title">{text(props.title)}</h2>
      <div className="desk-body">{renderNode(props.children)}</div>
    </section>
  ),
})

const Row = defineComponent({
  name: 'Row',
  description: 'Places children side by side, wrapping on narrow screens. Use for a few StatTiles.',
  props: z.object({ children: z.array(z.any()) }),
  component: ({ props, renderNode }) => <div className="row">{renderNode(props.children)}</div>,
})

const StatTile = defineComponent({
  name: 'StatTile',
  description: 'One headline number. value must come from a Query result or a built-in function over it, never typed in.',
  props: z.object({
    label: z.string(),
    value: z.union([z.number(), z.string()]),
    hint: z.string().optional(),
    tone: toneSchema.optional(),
  }),
  component: ({ props }) => (
    <article className={`stat tone-${props.tone ?? 'neutral'}`} aria-label={text(props.label)}>
      <span className="stat-label">{text(props.label)}</span>
      <strong className="stat-value">{typeof props.value === 'number' ? formatTokensOrCount(props.value) : text(props.value, '—') || '—'}</strong>
      {props.hint ? <span className="stat-hint">{text(props.hint)}</span> : null}
    </article>
  ),
})

function formatTokensOrCount(value: number) {
  return value >= 10_000 ? formatTokens(value) : value.toLocaleString('en-US')
}

const SessionList = defineComponent({
  name: 'SessionList',
  description:
    'Clickable list of session rows from list_sessions. Clicking a row sets selected to that session id. Bind selected to a $variable so a SessionDetail can follow it.',
  props: z.object({
    title: z.string(),
    sessions: z.array(z.any()),
    selected: reactive(z.string().optional()),
    emptyText: z.string().optional(),
  }),
  component: ({ props }) => {
    const field = useStateField('selected', props.selected)
    const isStreaming = useIsStreaming()
    const rows = asRows(props.sessions)
    return (
      <div className="panel">
        <h3 className="panel-title">
          {text(props.title)} <span className="count">{rows.length}</span>
        </h3>
        {rows.length === 0 ? (
          <p className="empty">{text(props.emptyText, 'Nothing here right now.')}</p>
        ) : (
          <ul className="session-list" aria-label={text(props.title)}>
            {rows.map((row) => {
              const id = text(row.id)
              const waiting = num(row.waitingMinutes)
              const active = field.value === id
              return (
                <li key={id}>
                  <button
                    type="button"
                    className={`session-row${active ? ' active' : ''}`}
                    aria-pressed={active}
                    disabled={isStreaming}
                    onClick={() => field.setValue(id)}
                  >
                    <span className={`tool-dot tool-${text(row.tool)}`} aria-hidden="true" />
                    <span className="session-main">
                      <span className="session-title">{text(row.title, id)}</span>
                      <span className="session-meta">
                        {text(row.tool)} · {text(row.project)}
                        {row.waitingReason ? ` · ${text(row.waitingReason)}` : ''}
                      </span>
                    </span>
                    {waiting !== null && waiting > 0 ? <span className="waited">{formatMinutes(waiting)}</span> : null}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    )
  },
})

const SessionDetail = defineComponent({
  name: 'SessionDetail',
  description:
    'Detail of one session from get_session: reason it waits, how long, recent events. actions holds ActionButtons such as snooze or mark handled. Shows a hint when session is empty or not found.',
  props: z.object({ session: z.any(), actions: z.array(z.any()).optional() }),
  component: ({ props, renderNode }) => {
    const session = props.session && typeof props.session === 'object' && 'id' in props.session ? (props.session as Row) : null
    if (!session) return <div className="panel detail empty">Pick a session to see what it needs.</div>
    const events = asRows(session.recentEvents)
    const waiting = num(session.waitingMinutes)
    return (
      <div className="panel detail" aria-label={`Session ${text(session.id)}`}>
        <h3 className="panel-title">{text(session.title)}</h3>
        <dl className="facts">
          <dt>Agent</dt>
          <dd>{text(session.tool)}</dd>
          <dt>Project</dt>
          <dd>{text(session.project)}</dd>
          <dt>Status</dt>
          <dd>{text(session.status)}</dd>
          {waiting !== null && waiting > 0 ? (
            <>
              <dt>Waiting</dt>
              <dd>{formatMinutes(waiting)}</dd>
            </>
          ) : null}
        </dl>
        {session.waitingReason ? <p className="reason">{text(session.waitingReason)}</p> : null}
        {events.length > 0 ? (
          <ol className="events">
            {events.map((event, index) => (
              <li key={index}>
                <time>{text(event.at).slice(11, 16)}</time> {text(event.summary)}
              </li>
            ))}
          </ol>
        ) : null}
        {props.actions ? <div className="actions">{renderNode(props.actions)}</div> : null}
      </div>
    )
  },
})

const UsageBars = defineComponent({
  name: 'UsageBars',
  description: 'Horizontal bar chart of usage_breakdown buckets. Pass buckets from the Query result; bars use totalTokens.',
  props: z.object({ title: z.string(), buckets: z.array(z.any()) }),
  component: ({ props }) => {
    const rows = asRows(props.buckets)
    const max = Math.max(1, ...rows.map((row) => num(row.totalTokens) ?? 0))
    return (
      <div className="panel">
        <h3 className="panel-title">{text(props.title)}</h3>
        {rows.length === 0 ? (
          <p className="empty">No usage in this range.</p>
        ) : (
          <ul className="bars" aria-label={text(props.title)}>
            {rows.map((row) => {
              const total = num(row.totalTokens) ?? 0
              return (
                <li key={text(row.key)} className="bar-row">
                  <span className="bar-key">{text(row.key)}</span>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(total / max) * 100}%` }} />
                  </span>
                  <span className="bar-value">{formatTokens(total)}</span>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    )
  },
})

const ChipGroup = defineComponent({
  name: 'ChipGroup',
  description:
    'Row of filter chips. options are the allowed values; value must be a $variable so Queries that read it refetch when a chip is clicked. Use "all" for no filter.',
  props: z.object({ label: z.string(), options: z.array(z.string()), value: reactive(z.string().optional()) }),
  component: ({ props }) => {
    const field = useStateField('chip', props.value)
    const isStreaming = useIsStreaming()
    const options = Array.isArray(props.options) ? props.options.map((option) => text(option)) : []
    return (
      <div className="chips" role="group" aria-label={text(props.label)}>
        <span className="chips-label">{text(props.label)}</span>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            className={`chip${field.value === option ? ' active' : ''}`}
            aria-pressed={field.value === option}
            disabled={isStreaming}
            onClick={() => field.setValue(option)}
          >
            {option}
          </button>
        ))}
      </div>
    )
  },
})

const QuotaMeters = defineComponent({
  name: 'QuotaMeters',
  description: 'Meters for quota_status rows: utilization percent and time until reset, riskiest first.',
  props: z.object({ title: z.string(), windows: z.array(z.any()) }),
  component: ({ props }) => {
    const rows = asRows(props.windows).sort((a, b) => (num(b.utilization) ?? 0) - (num(a.utilization) ?? 0))
    return (
      <div className="panel">
        <h3 className="panel-title">{text(props.title)}</h3>
        <ul className="meters">
          {rows.map((row) => {
            const raw = num(row.utilization)
            const used = raw === null ? null : Math.max(0, Math.min(100, raw))
            const reset = num(row.resetInMinutes)
            const tone = used === null ? 'unknown' : used >= 90 ? 'alert' : used >= 75 ? 'warn' : 'good'
            return (
              <li key={`${text(row.tool)}-${text(row.window)}`} className={`meter tone-${tone}`}>
                <span className="meter-name">
                  {text(row.tool)} <em>{text(row.window)}</em>
                </span>
                <span className="meter-track" role="meter" aria-valuenow={used ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={`${text(row.tool)} ${text(row.window)}`}>
                  <span className="meter-fill" style={{ width: `${used ?? 0}%` }} />
                </span>
                <span className="meter-value">{used === null ? '—' : `${used}%`}</span>
                <span className="meter-reset">{reset !== null ? `resets in ${formatMinutes(reset)}` : ''}</span>
              </li>
            )
          })}
        </ul>
      </div>
    )
  },
})

const Callout = defineComponent({
  name: 'Callout',
  description: 'Short highlighted message. tone: "info" | "warn" | "alert" | "good".',
  props: z.object({ tone: z.enum(['info', 'warn', 'alert', 'good']), title: z.string(), body: z.string().optional() }),
  component: ({ props }) => (
    <aside className={`callout tone-${props.tone}`} role="note">
      <strong>{text(props.title)}</strong>
      {props.body ? <span>{text(props.body)}</span> : null}
    </aside>
  ),
})

const ActionButton = defineComponent({
  name: 'ActionButton',
  description: 'Button that runs an action, e.g. Action([@Run(mutation), @Run(query), @Set($var, "")]). variant: "primary" | "secondary".',
  props: z.object({ label: z.string(), action: action().optional(), variant: z.enum(['primary', 'secondary']).optional() }),
  component: ({ props }) => {
    const triggerAction = useTriggerAction()
    const isStreaming = useIsStreaming()
    return (
      <button
        type="button"
        className={`action ${props.variant ?? 'primary'}`}
        disabled={isStreaming}
        onClick={() => void runFromClick(() => triggerAction(text(props.label), undefined, props.action as ActionPlan | undefined))}
      >
        {text(props.label)}
      </button>
    )
  },
})

export const deskLibrary = createLibrary({
  root: 'Desk',
  components: [Desk, Row, StatTile, SessionList, SessionDetail, UsageBars, ChipGroup, QuotaMeters, Callout, ActionButton],
})
