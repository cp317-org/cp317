import { act, fireEvent, render, screen, within } from '@testing-library/react'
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

it('locks an inline reply while submitting and keeps its failed draft separate from other replies', async () => {
  const reply: Reply = { id: '22222222-2222-4222-8222-222222222222', parentId: null, author: 'bob', body: 'First reply', date: '2026-11-12T12:00:00Z', upvotes: 0, downvotes: 0, userVote: null, canDelete: false }
  const second = { ...reply, id: '33333333-3333-4333-8333-333333333333', author: 'carol' }
  let reject!: (reason: Error) => void
  const respond = vi.fn(() => new Promise<Reply>((_resolve, failure) => { reject = failure }))
  render(<PostComments replies={[reply, second]} respond={respond} loading={false} error="" retry={() => {}} />)
  fireEvent.click(within(document.getElementById(`comment-${reply.id}`)!).getByRole('button', { name: 'Reply' }))
  fireEvent.change(screen.getByLabelText('Reply to bob'), { target: { value: 'Keep this inline draft' } })
  fireEvent.click(screen.getByRole('button', { name: 'Submit reply' }))
  expect(screen.getByLabelText('Reply to bob')).toBeDisabled()
  await act(async () => reject(new Error('Response was not saved.')))
  expect(screen.getByRole('alert')).toHaveTextContent('Response was not saved.')
  expect(screen.getByLabelText('Reply to bob')).toHaveValue('Keep this inline draft')
  fireEvent.click(within(document.getElementById(`comment-${second.id}`)!).getByRole('button', { name: 'Reply' }))
  expect(screen.getByLabelText('Reply to carol')).toHaveValue('')
  expect(screen.getByLabelText('Reply to bob')).toHaveValue('Keep this inline draft')
})

it.each(['draft', 'pending', 'failed'] as const)('preserves a child inline %s when deletion promotes it out of its parent', async state => {
  const parent: Reply = { id: '22222222-2222-4222-8222-222222222222', parentId: null, author: 'bob', body: 'Parent', date: '2026-11-12T12:00:00Z', upvotes: 0, downvotes: 0, userVote: null, canDelete: true }
  const child: Reply = { ...parent, id: '33333333-3333-4333-8333-333333333333', parentId: parent.id, author: 'carol', body: 'Surviving child' }
  let reject!: (reason: Error) => void
  const respond = vi.fn(() => new Promise<Reply>((_resolve, failure) => { reject = failure }))
  const props = { respond, loading: false, error: '', retry: () => {} }
  const view = render(<PostComments replies={[parent, child]} {...props} />)
  fireEvent.click(within(document.getElementById(`comment-${child.id}`)!).getByRole('button', { name: 'Reply' }))
  fireEvent.change(screen.getByLabelText('Reply to carol'), { target: { value: 'Draft for the surviving child' } })
  if (state !== 'draft') fireEvent.click(screen.getByRole('button', { name: 'Submit reply' }))
  if (state === 'failed') await act(async () => reject(new Error('Reply failed. Try again.')))
  view.rerender(<PostComments replies={[child]} {...props} />)
  expect(screen.queryByText(parent.body)).not.toBeInTheDocument()
  expect(screen.getByLabelText('Reply to carol')).toHaveValue('Draft for the surviving child')
  if (state === 'pending') {
    expect(screen.getByLabelText('Reply to carol')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Submitting…' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Submitting…' }))
    expect(respond).toHaveBeenCalledOnce()
    await act(async () => reject(new Error('Reply failed. Try again.')))
  }
  if (state !== 'draft') expect(screen.getByRole('alert')).toHaveTextContent('Reply failed. Try again.')
  expect(screen.getByLabelText('Reply to carol')).toBeEnabled()
})
