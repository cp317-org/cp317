import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import App from '../../App'

it('shows where a search matched in a saved note and restores the full list when cleared', async () => {
  localStorage.clear()
  render(<App />)
  const library = within(screen.getByRole('complementary', { name: 'Your library' }))
  const result = await library.findByRole('button', { name: 'Open note Designing a REST API' })
  const search = library.getByRole('searchbox', { name: 'Search notes' })

  fireEvent.change(search, { target: { value: 'json response' } })
  expect(library.getByText('1 of 2 notes')).toBeVisible()
  expect(result).toHaveAccessibleDescription(/JSON response/)
  expect(within(result).getByText('JSON response', { selector: 'mark' })).toBeVisible()

  fireEvent.change(search, { target: { value: 'no matching note' } })
  expect(library.getByText('0 of 2 notes')).toBeVisible()
  fireEvent.click(library.getByRole('button', { name: 'Clear search' }))
  expect(search).toHaveFocus()
  expect(search).toHaveValue('')
  expect(library.getByText('2 notes')).toBeVisible()
  expect(library.getByRole('button', { name: 'Open note Scrum fundamentals' })).toBeVisible()
})
