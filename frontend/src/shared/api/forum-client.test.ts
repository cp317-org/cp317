import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createForumComment, createForumPost, listForumComments, listForumPosts, submitReport,
  deleteForumPost, deleteForumComment, voteForumPost, voteForumComment
} from './forum-client'

const postId = '22222222-2222-4222-8222-222222222222'
const commentId = '33333333-3333-4333-8333-333333333333'

const report = {
  id: '11111111-1111-4111-8111-111111111111', reporter: '4', reporter_username: 'student',
  forum: postId, comment: null, reason: 'Spam', is_resolved: false, created_at: '2026-11-12T12:00:00Z',
}

const post = {
  id: postId, title: 'Routing question', content: 'How does routing work?', category: 'Study Question', course: 'CP317',
  tags: ['routing'], owner_username: 'alice', group: null, group_name: null, is_removed: false,
  comment_count: 0, replies: [], created_at: '2026-11-12T12:00:00Z', updated_at: '2026-11-12T12:00:00Z',
  upvotes: 0, downvotes: 0, user_vote: null, can_delete: true,
}

const comment = {
  id: commentId, forum: postId, owner_username: 'bob', content: 'Follow the next hop.', is_removed: false,
  created_at: '2026-11-12T12:01:00Z', updated_at: '2026-11-12T12:01:00Z',
  upvotes: 0, downvotes: 0, user_vote: null, can_delete: true,
}

const json = (body: unknown, status = 201) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const empty = (status = 204) => new Response(null, { status })

beforeEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'csrftoken=report-csrf; path=/'
})

describe('forum report client', () => {
  it('submits a forum-post report with credentials and CSRF', async () => {
    const fetch = vi.fn().mockResolvedValue(json(report))
    vi.stubGlobal('fetch', fetch)

    await expect(submitReport({ kind: 'post', id: postId }, '  Spam  ')).resolves.toMatchObject({ forum: postId })

    expect(fetch).toHaveBeenCalledWith('/api/forums/reports/', expect.objectContaining({
      method: 'POST', credentials: 'include',
      headers: expect.objectContaining({ 'X-CSRFToken': 'report-csrf' }),
      body: JSON.stringify({ forum: postId, reason: 'Spam' }),
    }))
  })

  it('submits a comment report without including a forum target', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ ...report, forum: null, comment: commentId, reason: 'Abusive reply' }))
    vi.stubGlobal('fetch', fetch)

    await submitReport({ kind: 'comment', id: commentId }, 'Abusive reply')

    expect(fetch).toHaveBeenCalledWith('/api/forums/reports/', expect.objectContaining({
      body: JSON.stringify({ comment: commentId, reason: 'Abusive reply' }),
    }))
  })

  it('rejects empty reasons and non-UUID sample IDs before making a request', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    await expect(submitReport({ kind: 'post', id: postId }, '  ')).rejects.toThrow('Enter a reason')
    await expect(submitReport({ kind: 'comment', id: 'local-sample-comment' }, 'Reason')).rejects.toThrow('not connected')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shows validation and authentication errors from the backend', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ reason: ['This field is required.'] }, 400))
      .mockResolvedValueOnce(json({}, 403)))

    await expect(submitReport({ kind: 'post', id: postId }, 'Spam')).rejects.toThrow('This field is required.')
    await expect(submitReport({ kind: 'post', id: postId }, 'Spam')).rejects.toThrow('Access denied')
  })

  it('does not accept a success response for a different target', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...report, forum: commentId })))

    await expect(submitReport({ kind: 'post', id: postId }, 'Spam')).rejects.toThrow('unexpected report response')
  })
})

describe('shared forum client', () => {
  it('lists backend posts and nested replies without local fallback', async () => {
    const fetch = vi.fn().mockResolvedValue(json([post]))
    vi.stubGlobal('fetch', fetch)

    await expect(listForumPosts()).resolves.toEqual([post])
    expect(fetch).toHaveBeenCalledWith('/api/forums/posts/', expect.objectContaining({ method: 'GET', credentials: 'include' }))
  })

  it('creates a post with supported fields and session CSRF, omitting local group IDs', async () => {
    const fetch = vi.fn().mockResolvedValue(json(post))
    vi.stubGlobal('fetch', fetch)
    const input = { title: post.title, content: post.content, category: 'Study Question' as const, course: 'CP317', tags: ['routing'] }

    await createForumPost(input)

    expect(fetch).toHaveBeenCalledWith('/api/forums/posts/', expect.objectContaining({
      method: 'POST', credentials: 'include', headers: expect.objectContaining({ 'X-CSRFToken': 'report-csrf' }),
      body: JSON.stringify(input),
    }))
  })

  it('lists and creates persistent comments for a post', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json([comment])).mockResolvedValueOnce(json(comment))
    vi.stubGlobal('fetch', fetch)

    await expect(listForumComments(postId)).resolves.toEqual([comment])
    await expect(createForumComment(postId, comment.content)).resolves.toEqual(comment)
    expect(fetch).toHaveBeenNthCalledWith(2, `/api/forums/posts/${postId}/comments/`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ content: comment.content }), credentials: 'include',
    }))
  })

  it('reads posts created by another account from the shared server collection after refetch', async () => {
    const sharedPosts = [post]
    const fetch = vi.fn(async (_url: string, options: RequestInit = {}) => {
      if (options.method === 'POST') {
        const saved = { ...post, ...(JSON.parse(String(options.body)) as object), id: postId }
        sharedPosts.unshift(saved)
        return json(saved, 201)
      }
      return json(sharedPosts)
    })
    vi.stubGlobal('fetch', fetch)

    await createForumPost({ title: 'A shared post', content: 'Visible to other accounts', category: 'General Discussion', course: '', tags: [] })
    const postsAsAnotherAccount = await listForumPosts()

    expect(postsAsAnotherAccount[0]).toMatchObject({ title: 'A shared post', owner_username: 'alice' })
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/forums/posts/', expect.objectContaining({ credentials: 'include' }))
  })

  it('surfaces auth and server validation failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({}, 403)).mockResolvedValueOnce(json({ title: ['This field is required.'] }, 400)))

    await expect(listForumPosts()).rejects.toThrow('Access denied')
    await expect(createForumPost({ title: '', content: 'Body', category: 'General Discussion', course: '', tags: [] })).rejects.toThrow('This field is required.')
  })
})

describe('forum deletion and voting', () => {
  it('deletes a forum post with CSRF protection', async () => {
    const fetch = vi.fn().mockResolvedValue(empty(204))
    vi.stubGlobal('fetch', fetch)

    await expect(deleteForumPost(postId)).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(`/api/forums/posts/${postId}/`, expect.objectContaining({
      method: 'DELETE', credentials: 'include', headers: expect.objectContaining({ 'X-CSRFToken': 'report-csrf' }),
    }))
  })

  it('deletes a forum comment with CSRF protection', async () => {
    const fetch = vi.fn().mockResolvedValue(empty(204))
    vi.stubGlobal('fetch', fetch)

    await expect(deleteForumComment(commentId)).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(`/api/forums/comments/${commentId}/`, expect.objectContaining({
      method: 'DELETE', credentials: 'include', headers: expect.objectContaining({ 'X-CSRFToken': 'report-csrf' }),
    }))
  })

  it('votes on a forum post and returns the new counts', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ upvotes: 1, downvotes: 0, user_vote: 1 }))
    vi.stubGlobal('fetch', fetch)

    await expect(voteForumPost(postId, 'upvote')).resolves.toEqual({ upvotes: 1, downvotes: 0, user_vote: 1 })
    expect(fetch).toHaveBeenCalledWith(`/api/forums/posts/${postId}/vote/`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ type: 'upvote' }),
    }))
  })

  it('votes on a comment and returns the new counts', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ upvotes: 0, downvotes: 1, user_vote: -1 }))
    vi.stubGlobal('fetch', fetch)

    await expect(voteForumComment(commentId, 'downvote')).resolves.toEqual({ upvotes: 0, downvotes: 1, user_vote: -1 })
    expect(fetch).toHaveBeenCalledWith(`/api/forums/comments/${commentId}/vote/`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ type: 'downvote' }),
    }))
  })

  it.each([
    { upvotes: -1, downvotes: 0, user_vote: null },
    { upvotes: 1.5, downvotes: 0, user_vote: 1 },
    { upvotes: 0, downvotes: 0, user_vote: 2 },
  ])('rejects malformed vote totals or selection: %j', async counts => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(counts)))
    await expect(voteForumPost(postId, 'upvote')).rejects.toThrow('unexpected forum response')
  })
})
