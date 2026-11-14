import { fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CollaborationRoutes } from './CollaborationRoutes'

const postId = '22222222-2222-4222-8222-222222222222'
const commentId = '33333333-3333-4333-8333-333333333333'

const post = {
  id: postId, title: 'How does routing work?', content: 'Please explain packet routing.',
  category: 'Study Question', course: 'CP317', tags: ['routing'], owner_username: 'alice',
  group: null, group_name: null, is_removed: false, comment_count: 0, replies: [],
  created_at: '2026-11-12T12:00:00Z', updated_at: '2026-11-12T12:00:00Z',
  upvotes: 0, downvotes: 0
}

const comment = {
  id: commentId, forum: postId, owner_username: 'bob', content: 'Follow the next hop.', is_removed: false,
  created_at: '2026-11-12T12:01:00Z', updated_at: '2026-11-12T12:01:00Z',
  upvotes: 0, downvotes: 0
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true } })
beforeEach(() => { vi.unstubAllGlobals() })

describe('shared discussion pages', () => {
  it('creates a backend post and comment and displays the server responses', async () => {
    const fetch = vi.fn(async (url: string, options: RequestInit = {}) => {
      if (url.endsWith('/forums/posts/') && options.method === 'POST') return json(post, 201)
      if (url.endsWith(`/forums/posts/${postId}/comments/`) && options.method === 'POST') return json(comment, 201)
      if (url.endsWith(`/forums/posts/${postId}/comments/`)) return json([])
      return json([])
    })
    vi.stubGlobal('fetch', fetch)
    render(<CollaborationRoutes section="discussions" username="alice" />)

    await screen.findByText('No discussions here yet. Try another filter or start a post.')
    fireEvent.click(screen.getByRole('button', { name: 'Ask a Question' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('Question title'), { target: { value: post.title } })
    fireEvent.change(dialog.getByLabelText('Detailed question description'), { target: { value: post.content } })
    fireEvent.change(dialog.getByLabelText('Course or subject'), { target: { value: 'CP317' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Post Question' }))

    expect(await screen.findByRole('heading', { name: post.title })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Report post' })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: comment.content } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit response' }))
    expect(await screen.findByText(comment.content)).toBeInTheDocument()
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(`/api/forums/posts/${postId}/comments/`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ content: comment.content }),
    })))
    expect(fetch).toHaveBeenCalledWith('/api/forums/posts/', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ title: post.title, content: post.content, category: 'Study Question', course: 'CP317', tags: [] }),
    }))
  })

  it('shows posts from other accounts with report controls and keeps empty states honest', async () => {
    const fetch = vi.fn(async (url: string) => url.endsWith('/forums/posts/') ? json([post]) : json([]))
    vi.stubGlobal('fetch', fetch)
    render(<CollaborationRoutes section="discussions" username="bob" />)

    expect(await screen.findByRole('button', { name: post.title })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Report post' })).toBeEnabled()
  })

  it('keeps an unsaved post in the form after an API validation error', async () => {
    let submitCount = 0
    const fetch = vi.fn(async (url: string, options: RequestInit = {}) => {
      if (url.endsWith('/forums/posts/') && options.method === 'POST') {
        submitCount += 1
        return submitCount === 1 ? json({ title: ['A post with this title already exists.'] }, 400) : json(post, 201)
      }
      return json([])
    })
    vi.stubGlobal('fetch', fetch)
    render(<CollaborationRoutes section="discussions" username="alice" />)
    await screen.findByText('No discussions here yet. Try another filter or start a post.')
    fireEvent.click(screen.getByRole('button', { name: 'Create Post' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('Post title'), { target: { value: post.title } })
    fireEvent.change(dialog.getByLabelText('Post content'), { target: { value: post.content } })
    fireEvent.click(dialog.getByRole('button', { name: 'Create Post' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent('A post with this title already exists.')
    expect(dialog.getByLabelText('Post title')).toHaveValue(post.title)
    expect(screen.queryByRole('heading', { name: post.title })).not.toBeInTheDocument()
  })

  it('keeps the community list empty without hardcoded records', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json([])))
    render(<CollaborationRoutes section="communities" />)

    await screen.findByText('No communities match. Try another search or create a community.')
    expect(screen.queryByText(/CP317 · Software Engineering|CP372 · Computer Networks|Quiet study crew/)).not.toBeInTheDocument()
  })
})