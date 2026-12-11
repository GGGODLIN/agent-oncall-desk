export const TOOLS = ['claude-code', 'codex', 'pi'] as const
export const STATUSES = ['waiting', 'running', 'done', 'snoozed', 'handled'] as const
export const PROJECTS = ['copper-kite', 'paper-orbit', 'moss-lantern', 'glass-fern'] as const
export const DEFAULT_DESK_NOW = '2026-12-18T09:00:00.000Z'

export type AgentTool = typeof TOOLS[number]
export type SessionStatus = typeof STATUSES[number]

export interface SessionEvent {
  at: string
  summary: string
}

export interface DeskSession {
  id: string
  tool: AgentTool
  project: string
  title: string
  status: SessionStatus
  waitingReason: string | null
  waitingSince: string | null
  waitingMinutes: number
  lastActivityAt: string
  recentEvents: SessionEvent[]
  snoozedUntil: string | null
  handledAt: string | null
}

export interface QuotaWindow {
  tool: AgentTool
  window: '5h' | '7d'
  utilization: number
  resetsAt: string
  resetInMinutes: number
}

export interface UsageEvent {
  date: string
  tool: AgentTool
  model: string
  project: string
  inputTokens: number
  outputTokens: number
}

type SessionSample = readonly [
  id: string, tool: AgentTool, project: typeof PROJECTS[number], title: string,
  status: 'waiting' | 'running' | 'done', minutesAgo: number, firstEvent: string, latestEvent: string,
]

const sessionSamples: readonly SessionSample[] = [
  ['desk-03', 'codex', 'paper-orbit', 'Choose a diagram legend', 'waiting', 100, 'Drew two legend layouts', 'Needs a decision on the legend order'],
  ['desk-01', 'claude-code', 'copper-kite', 'Review the route preview', 'waiting', 100, 'Prepared the route preview', 'Needs a choice between two route labels'],
  ['desk-02', 'claude-code', 'glass-fern', 'Check the search index', 'running', 4, 'Created sample records', 'Comparing prefix matches'],
  ['desk-04', 'codex', 'copper-kite', 'Validate the route cache', 'done', 38, 'Prepared cache scenarios', 'Verified cache expiration'],
  ['desk-05', 'pi', 'paper-orbit', 'Draft a chart palette', 'running', 2, 'Selected three palette options', 'Checking label contrast'],
  ['desk-06', 'pi', 'moss-lantern', 'Approve the tag labels', 'waiting', 60, 'Proposed tag labels', 'Needs approval of the short labels'],
  ['desk-07', 'claude-code', 'moss-lantern', 'Polish the empty state', 'done', 42, 'Drafted empty state text', 'Checked the no-results state'],
  ['desk-08', 'codex', 'glass-fern', 'Pick a refresh policy', 'waiting', 25, 'Compared refresh schedules', 'Needs a choice of refresh interval'],
  ['desk-09', 'pi', 'copper-kite', 'Run the route checks', 'done', 15, 'Prepared sample routes', 'Completed the route checks'],
  ['desk-10', 'claude-code', 'paper-orbit', 'Choose an export format', 'waiting', 5, 'Previewed two export formats', 'Needs a choice of default format'],
  ['desk-11', 'codex', 'moss-lantern', 'Check the label importer', 'running', 1, 'Created a sample label sheet', 'Checking duplicate labels'],
  ['desk-12', 'pi', 'glass-fern', 'Sketch the filter chips', 'running', 3, 'Outlined the filter states', 'Drafting the active state'],
]

const quotaSamples = [
  ['claude-code', '5h', 84, 42],
  ['claude-code', '7d', 58, 4320],
  ['codex', '5h', 71, 85],
  ['codex', '7d', 92, 2160],
  ['pi', '5h', 36, 120],
  ['pi', '7d', 49, 5760],
] as const

const modelSamples = [
  ['demo-claude-swift', 'claude-code', 4000, 800],
  ['demo-claude-deep', 'claude-code', 7300, 1660],
  ['demo-codex-swift', 'codex', 3600, 920],
  ['demo-codex-deep', 'codex', 6800, 1440],
  ['demo-pi-swift', 'pi', 2200, 510],
  ['demo-pi-deep', 'pi', 3100, 670],
] as const

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

function atMinuteOffset(now: number, minutes: number): string {
  return new Date(now + minutes * MINUTE_MS).toISOString()
}

export function createSeedSessions(now: number): DeskSession[] {
  return sessionSamples.map(([id, tool, project, title, status, minutesAgo, firstEvent, latestEvent]) => {
    const lastActivityAt = atMinuteOffset(now, -minutesAgo)
    const waiting = status === 'waiting'
    return {
      id, tool, project, title, status, lastActivityAt,
      waitingReason: waiting ? latestEvent : null,
      waitingSince: waiting ? lastActivityAt : null,
      waitingMinutes: waiting ? minutesAgo : 0,
      recentEvents: [
        { at: atMinuteOffset(now, -minutesAgo - 5), summary: firstEvent },
        { at: lastActivityAt, summary: latestEvent },
      ],
      snoozedUntil: null,
      handledAt: null,
    }
  })
}

export function createSeedQuotas(now: number): QuotaWindow[] {
  return quotaSamples.map(([tool, window, utilization, resetInMinutes]) => ({
    tool, window, utilization, resetInMinutes,
    resetsAt: atMinuteOffset(now, resetInMinutes),
  }))
}

export function seedUsageDates(now: number): string[] {
  return Array.from({ length: 7 }, (_, day) => new Date(now - (6 - day) * DAY_MS).toISOString().slice(0, 10))
}

export function createSeedUsageEvents(dates: readonly string[]): UsageEvent[] {
  return dates.flatMap((date, day) => modelSamples.map(([model, tool, input, output], index) => ({
    date, tool, model,
    project: PROJECTS[(day + index) % PROJECTS.length]!,
    inputTokens: input + day * (index + 1) * 100,
    outputTokens: output + day * (index + 1) * 10,
  })))
}
