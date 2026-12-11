import { createParser, Renderer } from '@openuidev/react-lang'
import { render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { library } from '../src/library'
import response from './fixtures/probe-live.oui?raw'

test('renders the recorded live StatTile before the rest of the answer arrives', () => {
  const parser = createParser(library.toJSONSchema(), library.root)
  const result = parser.parse(response)
  expect(result.meta.errors).toEqual([])
  expect(result.meta.incomplete).toBe(false)

  const [root, firstTile] = response.split('\n')
  const { rerender } = render(<Renderer response={`${root}\n${firstTile}\n`} library={library} isStreaming />)
  const running = within(screen.getByRole('article', { name: 'Running now' }))
  expect(running.getByRole('heading', { name: 'Running now' }).textContent).toBe('Running now')
  expect(running.getByText('12').textContent).toBe('12')
  expect(screen.queryByRole('article', { name: 'Queued' })).toBeNull()

  rerender(<Renderer response={response} library={library} isStreaming={false} />)
  expect(within(screen.getByRole('article', { name: 'Queued' })).getByText('4').textContent).toBe('4')
})
