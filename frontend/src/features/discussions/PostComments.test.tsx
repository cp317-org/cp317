import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PostComments } from './PostComments'
import type { Reply } from './types'

it('locks the submitted draft until confirmed and preserves it after failure', async () => {
  let reject!: (reason: Error) => void
  const respond = vi.fn(() => new Promise<Reply>((_resolve, failure) => { reject = failure }))
  render(<PostComments replies={[]} respond={respond} loading={false} error="" retry={() => {}} />)
  fireEvent.change(screen.getByLabelText('Your response'), { target: { value: 'Keep this draft' } })
  fireEvent.click(screen.getByRole('button', { name: 'Submit response' }))
  expect(screen.getByLabelText('Your response')).toBeDisabled()
  await act(async () => { reject(new Error('Network failed')) })
  expect(screen.getByLabelText('Your response')).toHaveValue('Keep this draft')
  expect(screen.getByLabelText('Your response')).toBeEnabled()
  expect(screen.getByRole('alert')).toHaveTextContent('Network failed')
})

it('allows public group reading while requiring membership to respond', () => {
  render(<PostComments replies={[]} respond={vi.fn()} loading={false} error="" retry={() => {}} canRespond={false} />)
  expect(screen.queryByLabelText('Your response')).not.toBeInTheDocument()
  expect(screen.getByText(/Join this community/)).toBeInTheDocument()
})
