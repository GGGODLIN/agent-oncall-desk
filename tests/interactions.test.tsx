import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DeskAnswer } from '../src/desk/answer'
import { recordings } from '../src/desk/replay'
import { createDeskTools, type DeskToolProvider } from '../src/desk/tools'

afterEach(cleanup)

function show(response: string, tools: DeskToolProvider = createDeskTools(), isStreaming = false) {
  return render(<DeskAnswer response={response} isStreaming={isStreaming} tools={tools} />)
}

const waitingRows = async () => within(await screen.findByRole('list', { name: /needs you/i })).findAllByRole('button')

describe('acting on an answer', () => {
  test('clicking a waiting session opens its detail, and snooze removes it from the list without a reload', async () => {
    show(recordings.waiting)
    const before = await waitingRows()
    fireEvent.click(before[0]!)
    const detail = await screen.findByLabelText('Session desk-01')
    expect(detail.textContent).toContain('Needs a choice between two route labels')
    expect(detail.textContent).toContain('Prepared the route preview')
    fireEvent.click(within(detail).getByRole('button', { name: /snooze 30m/i }))
    await waitFor(async () => expect((await waitingRows()).length).toBe(before.length - 1))
    expect(screen.queryByText('Review the route preview')).toBeNull()
  })

  test('mark handled removes exactly one session and repeating it on the store is harmless', async () => {
    const tools = createDeskTools()
    show(recordings.waiting, tools)
    const before = await waitingRows()
    fireEvent.click(before[1]!)
    await waitFor(() => expect(document.querySelector('[aria-label^="Session "]')).not.toBeNull())
    const detail = document.querySelector<HTMLElement>('[aria-label^="Session "]')!
    const id = detail.getAttribute('aria-label')!.replace('Session ', '')
    fireEvent.click(within(detail).getByRole('button', { name: /mark handled/i }))
    await waitFor(async () => expect((await waitingRows()).length).toBe(before.length - 1))
    await expect(tools.mark_handled!({ id })).resolves.toMatchObject({ id, status: 'handled' })
    expect((await waitingRows()).length).toBe(before.length - 1)
  })

  test('toggling the group-by chip regroups the bars to match the tool result', async () => {
    show(recordings.usage)
    await screen.findByRole('list', { name: /tokens by model/i })
    fireEvent.click(within(screen.getByRole('group', { name: 'Group by' })).getByRole('button', { name: 'tool' }))
    const bars = await screen.findByRole('list', { name: /tokens by tool/i })
    const expected = (await createDeskTools().usage_breakdown!({ groupBy: 'tool' })) as { buckets: { key: string }[] }
    expect(within(bars).getAllByRole('listitem').map((item) => item.textContent?.split(/\d/)[0])).toEqual(
      expected.buckets.map((bucket) => bucket.key),
    )
  })

  // Queries only run once generation ends, so the controls that exist mid-stream are the chips and buttons.
  test('buttons cannot fire while the answer is still streaming', async () => {
    const { rerender } = show(recordings.usage, createDeskTools(), true)
    const chips = within(await screen.findByRole('group', { name: 'Group by' })).getAllByRole('button')
    expect(chips.length).toBe(2)
    expect(chips.every((chip) => (chip as HTMLButtonElement).disabled)).toBe(true)
    rerender(<DeskAnswer response={recordings.usage} isStreaming={false} tools={createDeskTools()} />)
    await waitFor(() => expect(chips.every((chip) => !(chip as HTMLButtonElement).disabled)).toBe(true))
  })

  test('a line the library cannot draw leaves the rest visible and adds a small notice', async () => {
    const broken = recordings.limits.replace(/root = Desk\(([^,]+), \[/, 'root = Desk($1, [sparkle, ') + '\nsparkle = Sparkle("not a component")\n'
    show(broken)
    expect((await screen.findAllByRole('meter')).length).toBeGreaterThan(0)
    expect((await screen.findByRole('status')).textContent).toMatch(/could not be drawn/i)
  })

  test('a failing query shows its error with a retry, other parts stay usable, and loading ends', async () => {
    let usageCalls = 0
    const tools = createDeskTools()
    const flaky: DeskToolProvider = {
      ...tools,
      usage_breakdown: async (args) => {
        usageCalls += 1
        if (usageCalls === 1) throw new Error('usage service unavailable')
        return tools.usage_breakdown!(args)
      },
    }
    show(recordings.usage, flaky)
    const problem = await screen.findByRole('alert')
    expect(problem.textContent).toContain('usage_breakdown')
    expect((await screen.findAllByRole('meter')).length).toBeGreaterThan(0)
    fireEvent.click(within(problem).getByRole('button', { name: /try again/i }))
    expect(await screen.findByRole('list', { name: /tokens by model/i })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  test('an empty selection is not an error: the detail panel just asks you to pick', async () => {
    show(recordings.waiting)
    await waitingRows()
    expect(await screen.findByText('Pick a session to see what it needs.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
