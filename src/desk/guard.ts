// Every number on screen must come from a tool. The renderer cannot tell where a resolved value came from,
// so typed values are caught in the program text: a StatTile (top-level or inline) whose value is made only of
// literals or names bound to literals, and contains a digit, shows a dash instead.
const NUMBER = String.raw`-?\d[\d_]*(?:\.\d+)?`
const STRING = String.raw`"(?:[^"\\]|\\.)*"`
const OPEN_STRING = String.raw`"(?:[^"\\]|\\.)*$`
const TERM = String.raw`(?:${NUMBER}|${STRING}|${OPEN_STRING}|\w+)`
const DASH = '"—"'

const literalBinding = new RegExp(String.raw`^\s*(\w+)\s*=\s*(${NUMBER}|${STRING})\s*$`)
const statement = /^\s*(\w+)\s*=/
const tileValue = new RegExp(String.raw`(StatTile\(\s*${STRING}\s*,\s*)(${TERM}(?:\s*\+\s*${TERM})*)(?=\s*(?:[,)]|$))`, 'g')
const terms = new RegExp(TERM, 'g')

const isLiteral = (term: string) => /^-?\d/.test(term) || term.startsWith('"')

export function hideTypedNumbers(text: string): { text: string; hidden: string[] } {
  const lines = text.split('\n')
  const typedNames = new Set<string>()
  for (const line of lines) {
    const match = literalBinding.exec(line)
    if (match && /\d/.test(match[2]!)) typedNames.add(match[1]!)
  }
  const hidden: string[] = []
  const guarded = lines.map((line) =>
    line.replace(tileValue, (whole, head: string, value: string) => {
      const parts = value.match(terms) ?? []
      const typedOnly = parts.every((part) => isLiteral(part) || typedNames.has(part))
      const hasDigit = parts.some((part) => (isLiteral(part) && /\d/.test(part)) || typedNames.has(part))
      if (!typedOnly || !hasDigit) return whole
      hidden.push(statement.exec(line)?.[1] ?? 'StatTile')
      return head + DASH
    }),
  )
  return hidden.length ? { text: guarded.join('\n'), hidden } : { text, hidden }
}
