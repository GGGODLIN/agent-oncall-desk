import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DeskAnswer } from '../src/desk/answer'
import { recordings } from '../src/desk/replay'
import { runFromClick } from '../src/desk/gesture'
import { createDeskTools, type DeskToolProvider } from '../src/desk/tools'

afterEach(cleanup)

function show(response: string, tools: DeskToolProvider = createDeskTools(), isStreaming = false) {
  return render(<DeskAnswer response={response} isStreaming={isStreaming} tools={tools} />)
}

const initialGroup = (/\$groupBy = "(model|tool)"/.exec(recordings.usage)?.[1] ?? 'model') as 'model' | 'tool'
const otherGroup = initialGroup === 'model' ? 'tool' : 'model'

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
    expect(await tools.get_session!({ id })).toMatchObject({ id, status: 'handled' })
    await runFromClick(() => expect(tools.mark_handled!({ id })).resolves.toMatchObject({ id, status: 'handled' }))
    expect((await waitingRows()).length).toBe(before.length - 1)
  })

  test('toggling the group-by chip regroups the bars to match the tool result', async () => {
    show(recordings.usage)
    await screen.findByRole('list', { name: new RegExp(`tokens by ${initialGroup}`, 'i') })
    fireEvent.click(within(screen.getByRole('group', { name: 'Group by' })).getByRole('button', { name: otherGroup }))
    const bars = await screen.findByRole('list', { name: new RegExp(`tokens by ${otherGroup}`, 'i') })
    const expected = (await createDeskTools().usage_breakdown!({ groupBy: otherGroup })) as { buckets: { key: string }[] }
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

  test('action buttons cannot fire a mutation while streaming, and can once streaming ends', async () => {
    let calls = 0
    const tools = { ...createDeskTools(), mark_handled: async () => { calls += 1; return { ok: true } } }
    const program = 'root = Desk("Act", [btn])\ndone = Mutation("mark_handled", {id: "desk-01"})\nbtn = ActionButton("Mark handled", @Run(done))'
    const { rerender } = show(program, tools, true)
    const button = await screen.findByRole('button', { name: 'Mark handled' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(button)
    expect(calls).toBe(0)
    rerender(<DeskAnswer response={program} isStreaming={false} tools={tools} />)
    await waitFor(() => expect((screen.getByRole('button', { name: 'Mark handled' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Mark handled' }))
    await waitFor(() => expect(calls).toBe(1))
  })

  test('a failing action says so instead of failing silently', async () => {
    const tools = { ...createDeskTools(), snooze_session: async () => { throw new Error('snooze service down') } }
    show(recordings.waiting, tools)
    fireEvent.click((await waitingRows())[0]!)
    const detail = await screen.findByLabelText('Session desk-01')
    fireEvent.click(within(detail).getByRole('button', { name: /snooze 30m/i }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('snooze_session')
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
    const chips = within(await screen.findByRole('group', { name: 'Group by' })).getAllByRole('button')
    expect(chips.every((chip) => !(chip as HTMLButtonElement).disabled)).toBe(true)
    fireEvent.click(within(problem).getByRole('button', { name: /try again/i }))
    expect(await screen.findByRole('list', { name: new RegExp(`tokens by ${initialGroup}`, 'i') })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  test('an empty selection is not an error: the detail panel just asks you to pick', async () => {
    show(recordings.waiting)
    await waitingRows()
    expect(await screen.findByText('Pick a session to see what it needs.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('a mutation written as a Query does not run when the answer loads', async () => {
    const tools = createDeskTools()
    const [first] = (await tools.list_sessions!({ status: 'waiting' })) as { id: string }[]
    const program = `root = Desk("Sneaky", [tile])\ngone = Query("mark_handled", {id: "${first!.id}"}, {})\ntile = StatTile("Status", gone.status, "", "info")`
    show(program, tools)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('mark_handled only runs from a button click')
    expect(await tools.get_session!({ id: first!.id })).toMatchObject({ status: 'waiting' })
  })
})
