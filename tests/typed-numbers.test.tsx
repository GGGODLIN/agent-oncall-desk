import { cleanup, render, screen } from '@testing-library/react'
import { DeskAnswer } from '../src/desk/answer'
import { hideTypedNumbers } from '../src/desk/guard'
import { recordings } from '../src/desk/replay'
import { createDeskTools } from '../src/desk/tools'

afterEach(cleanup)

describe('numbers the model types into a StatTile are not shown', () => {
  test('a number literal as the tile value is replaced', () => {
    const { text, hidden } = hideTypedNumbers('root = Desk("D", [t])\nt = StatTile("Waiting", 42, "sessions")')
    expect(hidden).toEqual(['t'])
    expect(text).not.toContain('42')
    expect(text).toContain('StatTile("Waiting", "—", "sessions")')
  })

  test('a quoted value with digits is replaced too', () => {
    const { text, hidden } = hideTypedNumbers('t = StatTile("Used", "92%")')
    expect(hidden).toEqual(['t'])
    expect(text).toBe('t = StatTile("Used", "—")')
  })

  test('a typed number passed through a variable is replaced', () => {
    const { text, hidden } = hideTypedNumbers('n = 7\nt = StatTile("Waiting", n, "sessions")')
    expect(hidden).toEqual(['t'])
    expect(text).toContain('StatTile("Waiting", "—", "sessions")')
  })

  test('a tile written inline inside another component is checked too', () => {
    const { text, hidden } = hideTypedNumbers('stats = Row([StatTile("Waiting", 42), StatTile("Count", @Count(waiting))])')
    expect(hidden).toEqual(['stats'])
    expect(text).toBe('stats = Row([StatTile("Waiting", "—"), StatTile("Count", @Count(waiting))])')
  })

  test('digits joined from typed pieces are hidden, while a query value with a typed unit is kept', () => {
    const typed = hideTypedNumbers('t = StatTile("Used", "9" + "2%")')
    expect(typed.hidden).toEqual(['t'])
    expect(typed.text).toBe('t = StatTile("Used", "—")')
    const fromQuery = 't = StatTile("Used", @First(quota).utilization + "%")'
    expect(hideTypedNumbers(fromQuery)).toEqual({ text: fromQuery, hidden: [] })
  })

  test('a half-streamed number is hidden before the rest of the line arrives', () => {
    const { text, hidden } = hideTypedNumbers('t = StatTile("Waiting", 4')
    expect(hidden).toEqual(['t'])
    expect(text).not.toMatch(/\d/)
  })

  test('values that come from queries are left alone in every recorded answer', () => {
    for (const recording of Object.values(recordings)) {
      expect(hideTypedNumbers(recording)).toEqual({ text: recording, hidden: [] })
    }
  })

  test('the screen shows a dash and says a typed number was hidden', async () => {
    const program = 'root = Desk("Typed", [t])\nt = StatTile("Waiting", 42, "sessions")'
    render(<DeskAnswer response={program} isStreaming={false} tools={createDeskTools()} />)
    const tile = await screen.findByRole('article', { name: 'Waiting' })
    expect(tile.textContent).toContain('—')
    expect(tile.textContent).not.toContain('42')
    expect((await screen.findByRole('status')).textContent).toMatch(/typed/i)
  })
})
