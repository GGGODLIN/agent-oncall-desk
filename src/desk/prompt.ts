import { deskLibrary } from './library'
import { deskToolSpecs } from './tools'

export const presets = [
  { id: 'waiting', question: 'Which sessions are waiting on me?' },
  { id: 'usage', question: 'Where did my quota go this week?' },
  { id: 'limits', question: 'Is anything about to hit a limit?' },
] as const

export type PresetId = (typeof presets)[number]['id']

const triageExample = `root = Desk("Waiting on you", [stats, list, detail])
$selected = ""
waiting = Query("list_sessions", {status: "waiting"}, [])
current = Query("get_session", {id: $selected}, null)
stats = Row([waitCount])
waitCount = StatTile("Waiting", @Count(waiting), "sessions need a reply", "warn")
list = SessionList("Needs you", waiting, $selected, "Nobody is waiting on you.")
snooze = Mutation("snooze_session", {id: $selected, minutes: 30})
handled = Mutation("mark_handled", {id: $selected})
detail = SessionDetail(current, [snoozeBtn, handledBtn])
snoozeBtn = ActionButton("Snooze 30m", Action([@Run(snooze), @Run(waiting), @Set($selected, "")]), "secondary")
handledBtn = ActionButton("Mark handled", Action([@Run(handled), @Run(waiting), @Set($selected, "")]))`

const usageExample = `root = Desk("Usage this week", [filters, totals, bars])
$groupBy = "model"
$tool = "all"
usage = Query("usage_breakdown", {groupBy: $groupBy, tool: $tool}, {buckets: [], total: {totalTokens: 0}})
filters = Row([groupChips, toolChips])
groupChips = ChipGroup("Group by", ["model", "tool"], $groupBy)
toolChips = ChipGroup("Agent", ["all", "claude-code", "codex", "pi"], $tool)
totals = Row([total])
total = StatTile("Tokens", usage.total.totalTokens, "last 7 days")
bars = UsageBars("Tokens by " + $groupBy, usage.buckets)`

export const systemPrompt = deskLibrary.prompt({
  preamble:
    'You are the Agent On-Call Desk. A developer runs several AI coding agents and asks short questions about them. Answer every question with one screen in OpenUI Lang that shows exactly what the question needs, built from the components below.',
  tools: deskToolSpecs,
  toolExamples: [triageExample, usageExample],
  additionalRules: [
    'Every number, count, name and status on screen must come from a Query result or a built-in function over it. Never type data values into the program.',
    'Always start with root = Desk(...). Keep screens focused: two to five components.',
    'For waiting sessions use SessionList bound to $selected plus a SessionDetail fed by get_session with {id: $selected}, with snooze and mark-handled buttons that rerun the list.',
    'For usage use usage_breakdown with ChipGroup filters bound to $variables and UsageBars over usage.buckets. groupBy accepts only "model" or "tool"; the agent filter accepts "all", "claude-code", "codex" or "pi". Query defaults must be empty (no placeholder rows).',
    'For limits use quota_status with QuotaMeters, and a Callout that names the tightest window using values from the Query. quota_status rows already come riskiest first, so the tightest window is @First(quota); do not filter or re-sort it.',
    'Output only OpenUI Lang. No prose, no code fences.',
  ],
})
