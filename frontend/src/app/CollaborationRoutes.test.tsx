import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CollaborationRoutes } from './CollaborationRoutes'

const postId = '22222222-2222-4222-8222-222222222222'
const commentId = '33333333-3333-4333-8333-333333333333'

const post = {
  id: postId, title: 'How does routing work?', content: 'Please explain packet routing.',
  category: 'Study Question', course: 'CP317', tags: ['routing'], owner_username: 'alice',
  group: null, group_name: null, is_removed: false, comment_count: 0, replies: [],
  created_at: '2026-11-12T12:00:00Z', updated_at: '2026-11-12T12:00:00Z',
  upvotes: 0, downvotes: 0, user_vote: null, can_delete: true
}

const comment = {
  id: commentId, forum: postId, owner_username: 'bob', content: 'Follow the next hop.', is_removed: false,
  created_at: '2026-11-12T12:01:00Z', updated_at: '2026-11-12T12:01:00Z',
  upvotes: 0, downvotes: 0, user_vote: null, can_delete: true
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true } })
beforeEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('shared discussion pages', () => {
  it('moves focus to the page after opening and leaving a discussion', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url.endsWith('/posts/') ? [post] : [])))
    render(<CollaborationRoutes section="discussions" username="alice" />)
    const open = await screen.findByRole('button', { name: post.title })
    open.focus()
    fireEvent.click(open)
    expect(screen.getByRole('main')).toHaveFocus()
    const back = screen.getByRole('button', { name: '← Back to discussions' })
    back.focus()
    fireEvent.click(back)
    expect(screen.getByRole('main')).toHaveFocus()
  })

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
    vi.stubGlobal('fetch', vi.fn(async () => json([])))
    render(<CollaborationRoutes section="communities" />)

    await screen.findByText('No communities match. Try another search or create a community.')
    expect(screen.queryByText(/CP317 · Software Engineering|CP372 · Computer Networks|Quiet study crew/)).not.toBeInTheDocument()
  })

  it('shows saved votes, locks pending actions, and preserves server totals on detail and reload', async () => {
    let saved = { ...post, upvotes: 4, downvotes: 2, user_vote: 1 as number | null, can_delete: false }
    let finishVote!: (value: Response) => void
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/vote/')) return new Promise<Response>(resolve => { finishVote = resolve })
      return json(url.endsWith('/posts/') ? [saved] : [])
    }))
    const view = render(<CollaborationRoutes section="discussions" username="bob" />)
    const upvote = await screen.findByRole('button', { name: `Upvote ${post.title}` })
    expect(upvote).toHaveAttribute('aria-pressed', 'true')
    expect(upvote).toHaveTextContent('4')
    fireEvent.click(screen.getByRole('button', { name: `Downvote ${post.title}` }))
    expect(upvote).toBeDisabled()
    expect(screen.getByRole('button', { name: `Downvote ${post.title}` })).toBeDisabled()
    saved = { ...saved, upvotes: 3, downvotes: 3, user_vote: -1 }
    await act(async () => finishVote(json({ upvotes: 3, downvotes: 3, user_vote: -1 })))
    fireEvent.click(screen.getByRole('button', { name: post.title }))
    expect(screen.getByRole('button', { name: `Downvote ${post.title}` })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: `Upvote ${post.title}` })).toHaveTextContent('3')
    view.unmount()
    render(<CollaborationRoutes section="discussions" username="bob" />)
    expect(await screen.findByRole('button', { name: `Downvote ${post.title}` })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: `Downvote ${post.title}` }))
    await act(async () => finishVote(json({ upvotes: 3, downvotes: 2, user_vote: null })))
    expect(screen.getByRole('button', { name: `Downvote ${post.title}` })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: `Downvote ${post.title}` })).toHaveTextContent('2')
  })

  it('shows failed votes and deletions without changing content and honors server deletion permission', async () => {
    let deleted = false
    let allowDelete = false
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith('/vote/')) return json({ detail: 'Join this community before voting.' }, 403)
      if (options.method === 'DELETE') {
        if (!allowDelete) return json({ detail: 'Please retry deletion.' }, 503)
        deleted = true
        return new Response(null, { status: 204 })
      }
      return json(url.endsWith('/posts/') && !deleted ? [post] : [])
    })
    vi.stubGlobal('fetch', fetch)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<CollaborationRoutes section="discussions" username="moderator" />)
    fireEvent.click(await screen.findByRole('button', { name: `Upvote ${post.title}` }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Join this community before voting.')
    expect(screen.getByRole('button', { name: `Upvote ${post.title}` })).toHaveTextContent('0')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(fetch.mock.calls.some(([, options]) => options.method === 'DELETE')).toBe(false)
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Please retry deletion.')
    expect(screen.getByRole('button', { name: post.title })).toBeInTheDocument()
    allowDelete = true
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: post.title })).not.toBeInTheDocument())
  })

  it('hides deletion when the server denies it even for a matching displayed author', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url.endsWith('/posts/') ? [{ ...post, can_delete: false }] : [])))
    render(<CollaborationRoutes section="discussions" username="alice" />)
    await screen.findByRole('button', { name: post.title })
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('votes and deletes replies without losing the main draft, reporting, or surviving child replies', async () => {
    const parent = { ...comment, parent: null, upvotes: 2, downvotes: 1, user_vote: -1 as number | null }
    const child = { ...comment, id: '44444444-4444-4444-8444-444444444444', parent: comment.id, owner_username: 'carol', content: 'Child reply stays visible', can_delete: false }
    let replies = [parent, child]
    let finishVote!: (value: Response) => void
    vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith('/vote/')) return new Promise<Response>(resolve => { finishVote = resolve })
      if (options.method === 'DELETE') { replies = [child]; return new Response(null, { status: 204 }) }
      if (url.endsWith('/comments/')) return json(replies)
      return json(url.endsWith('/posts/') ? [{ ...post, replies }] : [])
    }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<CollaborationRoutes section="discussions" username="moderator" />)
    fireEvent.click(await screen.findByRole('button', { name: post.title }))
    const downvote = await screen.findByRole('button', { name: 'Downvote response by bob' })
    expect(downvote).toHaveAttribute('aria-pressed', 'true')
    expect(downvote).toHaveTextContent('1')
    expect(screen.getAllByRole('button', { name: 'Report comment' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Delete response by carol' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: 'Keep my draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Upvote response by bob' }))
    expect(downvote).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete response by bob' })).toBeDisabled()
    replies = [{ ...parent, upvotes: 3, downvotes: 0, user_vote: 1 }, child]
    await act(async () => finishVote(json({ upvotes: 3, downvotes: 0, user_vote: 1 })))
    expect(screen.getByRole('button', { name: 'Upvote response by bob' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Upvote response by bob' })).toHaveTextContent('3')
    fireEvent.click(screen.getByRole('button', { name: 'Delete response by bob' }))
    await waitFor(() => expect(screen.queryByText(comment.content)).not.toBeInTheDocument())
    expect(screen.getByText(child.content)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Report comment' })).toBeInTheDocument()
    expect(screen.getByLabelText('Your response')).toHaveValue('Keep my draft')
  })

  it('shows failed reply actions without changing the reply and lets the user retry', async () => {
    let allowDelete = false
    let deleted = false
    vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith('/vote/')) return json({ detail: 'Join this community before voting.' }, 403)
      if (options.method === 'DELETE') {
        if (!allowDelete) return json({ detail: 'Could not delete this response.' }, 503)
        deleted = true
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/comments/')) return json(deleted ? [] : [comment])
      return json(url.endsWith('/posts/') ? [{ ...post, replies: deleted ? [] : [comment] }] : [])
    }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<CollaborationRoutes section="discussions" username="moderator" />)
    fireEvent.click(await screen.findByRole('button', { name: post.title }))
    fireEvent.click(await screen.findByRole('button', { name: 'Upvote response by bob' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Join this community before voting.')
    expect(screen.getByRole('button', { name: 'Upvote response by bob' })).toHaveTextContent('0')
    fireEvent.click(screen.getByRole('button', { name: 'Delete response by bob' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete this response.')
    expect(screen.getByText(comment.content)).toBeInTheDocument()
    allowDelete = true
    fireEvent.click(screen.getByRole('button', { name: 'Delete response by bob' }))
    await waitFor(() => expect(screen.queryByText(comment.content)).not.toBeInTheDocument())
  })
})
