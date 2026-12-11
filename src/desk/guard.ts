// Every number on screen must come from a tool. The renderer cannot tell where a resolved value came from,
// so typed values are caught in the program text: a StatTile whose value is a number literal, a quoted value
// with digits, or a name bound to one of those, shows a dash instead.
const NUMBER = String.raw`-?\d[\d_]*(?:\.\d+)?`
const STRING = String.raw`"(?:[^"\\]|\\.)*"`
const OPEN_STRING = String.raw`"(?:[^"\\]|\\.)*$`
const DASH = '"—"'

const literalBinding = new RegExp(String.raw`^\s*(\w+)\s*=\s*(${NUMBER}|${STRING})\s*$`)
const tileValue = new RegExp(
  String.raw`^(\s*(\w+)\s*=\s*StatTile\(\s*${STRING}\s*,\s*)(${NUMBER}|${STRING}|${OPEN_STRING}|\w+)(?=\s*(?:[,)]|$))`,
)

const isTypedLiteral = (value: string) => /^-?\d/.test(value) || (value.startsWith('"') && /\d/.test(value))

export function hideTypedNumbers(text: string): { text: string; hidden: string[] } {
  const lines = text.split('\n')
  const typedNames = new Set<string>()
  for (const line of lines) {
    const match = literalBinding.exec(line)
    if (match && isTypedLiteral(match[2]!)) typedNames.add(match[1]!)
  }
  const hidden: string[] = []
  const guarded = lines.map((line) =>
    line.replace(tileValue, (whole, head: string, name: string, value: string) => {
      if (!isTypedLiteral(value) && !typedNames.has(value)) return whole
      hidden.push(name)
      return head + DASH
    }),
  )
  return hidden.length ? { text: guarded.join('\n'), hidden } : { text, hidden }
}
