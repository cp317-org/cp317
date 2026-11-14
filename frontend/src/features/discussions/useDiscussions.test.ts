import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useDiscussions } from './useDiscussions'

const id = '22222222-2222-4222-8222-222222222222'
const comment = { id: '33333333-3333-4333-8333-333333333333', forum: id, parent: null, owner_username: 'bob', content: 'Reply', is_removed: false, created_at: '2026-11-12T12:00:00Z', updated_at: '2026-11-12T12:00:00Z', upvotes: 0, downvotes: 0, user_vote: null, can_delete: true }
const post = { id, title: 'Discussion', content: 'Body', category: 'General Discussion', course: '', tags: [], owner_username: 'alice', group: null, group_name: null, is_removed: false, comment_count: 1, replies: [comment], created_at: comment.created_at, updated_at: comment.updated_at, upvotes: 0, downvotes: 0, user_vote: null, can_delete: true }
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
beforeEach(() => vi.unstubAllGlobals())

it('drops moderated records after authoritative refetches', async () => {
  let posts = [post]
  vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url.endsWith('/comments/') ? [] : posts)))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  await act(async () => { await result.current.loadComments(id) })
  expect(result.current.posts[0].replies).toEqual([])
  posts = []
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.posts).toEqual([]))
})

it('deduplicates a created reply already observed by a simultaneous GET', async () => {
  let resolveCreate!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    if (options.method === 'POST') return new Promise<Response>(resolve => { resolveCreate = resolve })
    return json(url.endsWith('/comments/') ? [comment] : [{ ...post, replies: [] }])
  }))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  let writing!: Promise<unknown>
  act(() => { writing = result.current.respond(id, 'Reply') })
  await act(async () => { await result.current.loadComments(id) })
  await act(async () => { resolveCreate(json(comment)); await writing })
  expect(result.current.posts[0].replies).toHaveLength(1)
})

it('preserves a newly confirmed reply when an older GET arrives afterward', async () => {
  let resolveRead!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    if (options.method === 'POST') return json(comment)
    if (url.endsWith('/comments/')) return new Promise<Response>(resolve => { resolveRead = resolve })
    return json([{ ...post, replies: [] }])
  }))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  let reading!: Promise<unknown>
  act(() => { reading = result.current.loadComments(id) })
  await act(async () => { await result.current.respond(id, 'Reply') })
  await act(async () => { resolveRead(json([])); await reading })
  expect(result.current.posts[0].replies).toHaveLength(1)
})

it('ignores private post and comment reads started before group access was lost', async () => {
  const groupId = '11111111-1111-4111-8111-111111111111'
  const privatePost = { ...post, group: groupId, replies: [] }
  let reads = 0
  let finishPosts!: (value: Response) => void
  let finishComments!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/comments/')) return new Promise<Response>(resolve => { finishComments = resolve })
    if (++reads === 1) return json([privatePost])
    if (reads === 2) return new Promise<Response>(resolve => { finishPosts = resolve })
    return json([])
  }))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  act(() => result.current.retry())
  await waitFor(() => expect(reads).toBe(2))
  let readingComments!: Promise<void>
  act(() => { readingComments = result.current.loadComments(id) })
  act(() => result.current.refreshGroupAccess(groupId, true))
  expect(result.current.posts).toEqual([])
  await act(async () => {
    finishPosts(json([privatePost]))
    finishComments(json([comment]))
    await readingComments
  })
  expect(result.current.posts).toEqual([])
  expect(result.current.commentsLoading).toBe(false)
})

it('does not restore private content from a post confirmed after leaving the group', async () => {
  const groupId = '11111111-1111-4111-8111-111111111111'
  let finishCreate!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'POST') return new Promise<Response>(resolve => { finishCreate = resolve })
    return json([])
  }))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.loading).toBe(false))
  let writing!: Promise<unknown>
  act(() => { writing = result.current.createPost({ title: post.title, body: post.content, category: 'General Discussion', course: '', tags: [] }, groupId) })
  act(() => result.current.refreshGroupAccess(groupId, true))
  await act(async () => { finishCreate(json({ ...post, group: groupId })); await writing })
  expect(result.current.posts).toEqual([])
})

it('serializes votes and preserves confirmed server counts against an older post read', async () => {
  let reads = 0
  let finishRead!: (value: Response) => void
  let finishVote!: (value: Response) => void
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/vote/')) return new Promise<Response>(resolve => { finishVote = resolve })
    if (++reads === 1) return json([post])
    return new Promise<Response>(resolve => { finishRead = resolve })
  })
  vi.stubGlobal('fetch', fetch)
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  act(() => result.current.retry())
  await waitFor(() => expect(reads).toBe(2))
  let voting!: Promise<void>
  act(() => {
    voting = result.current.votePost(id, 'upvote')
    void result.current.votePost(id, 'downvote')
  })
  expect(result.current.busyItemId).toBe(id)
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/vote/'))).toHaveLength(1)
  await act(async () => { finishVote(json({ upvotes: 4, downvotes: 2, user_vote: 1 })); await voting })
  await act(async () => finishRead(json([post])))
  expect(result.current.posts[0]).toMatchObject({ upvotes: 4, downvotes: 2, userVote: 1 })
  expect(result.current.busyItemId).toBe('')
})

it('does not resurrect a confirmed deletion from an older post read', async () => {
  let reads = 0
  let finishRead!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'DELETE') return new Response(null, { status: 204 })
    if (++reads === 1) return json([post])
    if (reads === 2) return new Promise<Response>(resolve => { finishRead = resolve })
    return json([])
  }))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  act(() => result.current.retry())
  await waitFor(() => expect(reads).toBe(2))
  await act(async () => { await result.current.deletePost(id) })
  expect(result.current.posts).toEqual([])
  await act(async () => finishRead(json([post])))
  expect(result.current.posts).toEqual([])
})

it('does not retain a moderated post just because its earlier vote is confirmed during refresh', async () => {
  let reads = 0
  let finishRead!: (value: Response) => void
  let finishVote!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/vote/')) return new Promise<Response>(resolve => { finishVote = resolve })
    if (++reads === 1) return json([post])
    return new Promise<Response>(resolve => { finishRead = resolve })
  }))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  let voting!: Promise<void>
  act(() => { voting = result.current.votePost(id, 'upvote') })
  act(() => result.current.retry())
  await waitFor(() => expect(reads).toBe(2))
  await act(async () => { finishVote(json({ upvotes: 1, downvotes: 0, user_vote: 1 })); await voting })
  await act(async () => finishRead(json([])))
  expect(result.current.posts).toEqual([])
})

it('serializes reply actions and ignores older post and reply reads after a confirmed vote', async () => {
  let reads = 0
  let finishPosts!: (value: Response) => void
  let finishComments!: (value: Response) => void
  let finishVote!: (value: Response) => void
  const saved = { ...comment, upvotes: 3, downvotes: 1, user_vote: 1 }
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/vote/')) return new Promise<Response>(resolve => { finishVote = resolve })
    if (url.endsWith('/comments/')) return new Promise<Response>(resolve => { finishComments = resolve })
    if (++reads === 1) return json([post])
    if (reads === 2) return new Promise<Response>(resolve => { finishPosts = resolve })
    return json([{ ...post, replies: [saved] }])
  })
  vi.stubGlobal('fetch', fetch)
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  act(() => result.current.retry())
  let reading!: Promise<void>
  let voting!: Promise<void>
  act(() => {
    reading = result.current.loadComments(id)
    voting = result.current.voteComment(id, comment.id, 'upvote')
    void result.current.voteComment(id, comment.id, 'downvote')
  })
  expect(result.current.busyItemId).toBe(comment.id)
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/vote/'))).toHaveLength(1)
  await act(async () => { finishVote(json({ upvotes: 3, downvotes: 1, user_vote: 1 })); await voting })
  await act(async () => { finishPosts(json([post])); finishComments(json([comment])); await reading })
  expect(result.current.posts[0].replies[0]).toMatchObject({ upvotes: 3, downvotes: 1, userVote: 1 })
  expect(result.current.busyItemId).toBe('')
})

it('keeps descendants and ignores older reads after deleting their parent reply', async () => {
  const child = { ...comment, id: '44444444-4444-4444-8444-444444444444', parent: comment.id, content: 'Child reply' }
  let reads = 0
  let finishPosts!: (value: Response) => void
  let finishComments!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    if (options.method === 'DELETE') return new Response(null, { status: 204 })
    if (url.endsWith('/comments/')) return new Promise<Response>(resolve => { finishComments = resolve })
    if (++reads === 1) return json([{ ...post, replies: [comment, child] }])
    if (reads === 2) return new Promise<Response>(resolve => { finishPosts = resolve })
    return json([{ ...post, replies: [child] }])
  }))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  act(() => result.current.retry())
  let reading!: Promise<void>
  act(() => { reading = result.current.loadComments(id) })
  await act(async () => { await result.current.deleteComment(id, comment.id) })
  await act(async () => {
    finishPosts(json([{ ...post, replies: [comment, child] }]))
    finishComments(json([comment, child]))
    await reading
  })
  expect(result.current.posts[0].replies).toHaveLength(1)
  expect(result.current.posts[0].replies[0]).toMatchObject({ id: child.id, parentId: comment.id })
})

it('does not retain a moderated reply when a vote response arrives after its removal', async () => {
  let reads = 0
  let finishVote!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/vote/')) return new Promise<Response>(resolve => { finishVote = resolve })
    return json([{ ...post, replies: ++reads === 1 ? [comment] : [] }])
  }))
  const { result } = renderHook(() => useDiscussions())
  await waitFor(() => expect(result.current.posts).toHaveLength(1))
  let voting!: Promise<void>
  act(() => { voting = result.current.voteComment(id, comment.id, 'upvote') })
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.posts[0].replies).toEqual([]))
  await act(async () => { finishVote(json({ upvotes: 1, downvotes: 0, user_vote: 1 })); await voting })
  expect(result.current.posts[0].replies).toEqual([])
})
