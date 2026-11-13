import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReportControl } from './ReportControl'

const postId = '22222222-2222-4222-8222-222222222222'
const commentId = '33333333-3333-4333-8333-333333333333'
const report = {
  id: '11111111-1111-4111-8111-111111111111', reporter: '4', reporter_username: 'student',
  forum: postId, comment: null, reason: 'Spam', is_resolved: false, created_at: '2026-11-12T12:00:00Z',
}
const json = (body: unknown, status = 201) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true } })
beforeEach(() => { vi.unstubAllGlobals() })

describe('forum reporting UI', () => {
  it('submits a post report and confirms only after the API succeeds', async () => {
    const fetch = vi.fn().mockResolvedValue(json(report))
    vi.stubGlobal('fetch', fetch)
    render(<ReportControl target={{ kind: 'post', id: postId }} author="alex" currentUsername="student" />)

    fireEvent.click(screen.getByRole('button', { name: 'Report post' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Report forum post' }))
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Spam' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Submit report' }))

    expect(await dialog.findByRole('status')).toHaveTextContent('Your report was submitted')
    expect(fetch).toHaveBeenCalledWith('/api/forums/reports/', expect.objectContaining({ body: JSON.stringify({ forum: postId, reason: 'Spam' }) }))
  })

  it('submits a comment report with the comment target', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ ...report, forum: null, comment: commentId, reason: 'Abusive reply' }))
    vi.stubGlobal('fetch', fetch)
    render(<ReportControl target={{ kind: 'comment', id: commentId }} />)

    fireEvent.click(screen.getByRole('button', { name: 'Report comment' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Report comment' }))
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Abusive reply' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Submit report' }))

    expect(await dialog.findByRole('status')).toHaveTextContent('Your report was submitted')
    expect(fetch).toHaveBeenCalledWith('/api/forums/reports/', expect.objectContaining({ body: JSON.stringify({ comment: commentId, reason: 'Abusive reply' }) }))
  })

  it('requires a reason and reports API errors without claiming success', async () => {
    const fetch = vi.fn().mockResolvedValue(json({}, 403))
    vi.stubGlobal('fetch', fetch)
    render(<ReportControl target={{ kind: 'post', id: postId }} author="alex" currentUsername="student" />)

    fireEvent.click(screen.getByRole('button', { name: 'Report post' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Report forum post' }))
    expect(dialog.getByRole('button', { name: 'Submit report' })).toBeDisabled()
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Spam' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Submit report' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent('Access denied')
    expect(dialog.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows a disabled report action for local posts instead of sending invalid IDs', () => {
    render(<ReportControl target={{ kind: 'post', id: 'requirements' }} author="alex" currentUsername="student" />)
    expect(screen.getByRole('button', { name: 'Report post' })).toBeDisabled()
    expect(screen.getByText(/not connected to a reportable forum record/i)).toBeInTheDocument()
  })

  it('keeps the action visible but disabled when the current user identity is unavailable', () => {
    render(<ReportControl target={{ kind: 'post', id: postId }} author="alex" />)
    expect(screen.getByRole('button', { name: 'Report post' })).toBeDisabled()
    expect(screen.getByText('Sign in to report this post.')).toBeInTheDocument()
  })

  it('offers reporting for another user and hides it for the current user', () => {
    const other = render(<ReportControl target={{ kind: 'post', id: postId }} author="alex" currentUsername="student" />)
    expect(screen.getByRole('button', { name: 'Report post' })).toBeInTheDocument()
    other.unmount()

    const own = render(<ReportControl target={{ kind: 'post', id: postId }} author="student" currentUsername="student" />)
    expect(screen.queryByRole('button', { name: 'Report post' })).not.toBeInTheDocument()
    own.unmount()
  })
})
