import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { useCommunities } from './useCommunities'
import { CollaborationRoutes } from '../../app/CollaborationRoutes'
const group = { id: '11111111-1111-4111-8111-111111111111', name: 'CP317 team', description: 'Private study group', tags: ['cp317'], visibility: 'private' as const, owner_username: 'alice', created_at: '2026-11-12T12:00:00Z', joined: true, member_count: 1, role: 'owner' as const, can_post: true, can_view_members: true }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true } })
beforeEach(() => vi.unstubAllGlobals())

it('creates a persistent group and loads it again after remount', async () => {
  const stored: typeof group[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'POST') { stored.push(group); return json(group, 201) }
    return json(stored)
  }))
  const first = renderHook(() => useCommunities())
  await waitFor(() => expect(first.result.current.loading).toBe(false))
  await act(async () => { await first.result.current.createCommunity({ name: group.name, description: group.description, tags: group.tags, visibility: 'private' }) })
  first.unmount()
  const second = renderHook(() => useCommunities())
  await waitFor(() => expect(second.result.current.communities).toEqual([group]))
})

it('persists join and leave and uses server member counts', async () => {
  let joined = false
  const record = () => ({ ...group, visibility: 'public', role: joined ? 'member' : null, joined, can_post: joined, can_view_members: joined, member_count: joined ? 2 : 1 })
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/membership/')) {
      joined = options.method === 'POST'
      return joined ? json(record()) : new Response(null, { status: 204 })
    }
    return json([record()])
  })
  vi.stubGlobal('fetch', fetch)
  const { result } = renderHook(() => useCommunities())
  await waitFor(() => expect(result.current.communities).toHaveLength(1))
  await act(async () => { await result.current.toggleMembership(group.id) })
  expect(result.current.communities[0]).toMatchObject({ joined: true, member_count: 2 })
  await act(async () => { await result.current.toggleMembership(group.id) })
  expect(result.current.communities[0]).toMatchObject({ joined: false, member_count: 1 })
})

it('keeps private-community posts attached to their real group', async () => {
  const post = { id: '22222222-2222-4222-8222-222222222222', title: 'Private question', content: 'Team only', category: 'General Discussion', course: '', tags: [], owner_username: 'alice', group: group.id, group_name: group.name, is_removed: false, comment_count: 0, replies: [], created_at: group.created_at, updated_at: group.created_at, upvotes: 0, downvotes: 0, user_vote: null, can_delete: true }
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/groups/')) return json([group])
    if (url.endsWith('/posts/') && options.method === 'POST') return json(post, 201)
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<CollaborationRoutes section="communities" username="alice" />)
  fireEvent.click(await screen.findByRole('button', { name: group.name }))
  fireEvent.click(screen.getByRole('button', { name: 'Create Post' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText(/Posting to CP317 team · Members only/)).toBeInTheDocument()
  fireEvent.change(dialog.getByLabelText('Post title'), { target: { value: post.title } })
  fireEvent.change(dialog.getByLabelText('Post content'), { target: { value: post.content } })
  fireEvent.click(dialog.getByRole('button', { name: 'Create Post' }))
  await screen.findByRole('heading', { name: post.title })
  expect(fetch).toHaveBeenCalledWith('/api/forums/posts/', expect.objectContaining({ method: 'POST', body: JSON.stringify({ title: post.title, content: post.content, category: post.category, course: '', tags: [], group: group.id }) }))
})

it('uses server capabilities so staff can read and post in a private group without joining', async () => {
  const staffGroup = { ...group, joined: false, role: null, can_post: true, can_view_members: true }
  const post = { id: '22222222-2222-4222-8222-222222222222', title: 'Private team post', content: 'Visible to authorized staff', category: 'General Discussion', course: '', tags: [], owner_username: 'alice', group: group.id, group_name: group.name, is_removed: false, comment_count: 0, replies: [], created_at: group.created_at, updated_at: group.created_at, upvotes: 0, downvotes: 0, user_vote: null, can_delete: true }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/groups/')) return json([staffGroup])
    if (url.endsWith('/posts/')) return json([post])
    return json([])
  }))
  render(<CollaborationRoutes section="communities" username="staff" />)
  fireEvent.click(await screen.findByRole('button', { name: group.name }))
  expect(screen.getByRole('button', { name: 'Create Post' })).toBeEnabled()
  expect(screen.getByRole('heading', { name: 'Members' })).toBeInTheDocument()
  fireEvent.click(await screen.findByRole('button', { name: post.title }))
  expect(screen.getByLabelText('Your response')).toBeEnabled()
  await waitFor(() => expect(screen.getByLabelText(/Share a Markdown/)).toBeEnabled())
})

it('clears private discussions when leaving from a community card before the follow-up group read finishes', async () => {
  const memberGroup = { ...group, role: 'moderator' as const, owner_username: 'alice' }
  const post = { id: '22222222-2222-4222-8222-222222222222', title: 'Private cached post', content: 'Private cached content', category: 'General Discussion', course: '', tags: [], owner_username: 'alice', group: group.id, group_name: group.name, is_removed: false, comment_count: 0, replies: [], created_at: group.created_at, updated_at: group.created_at, upvotes: 0, downvotes: 0, user_vote: null, can_delete: true }
  const report = { id: '33333333-3333-4333-8333-333333333333', reporter: '2', reporter_username: 'bob', forum: post.id, comment: null, reason: 'Spam', is_resolved: false, created_at: group.created_at, target_kind: 'post', target_title: post.title, target_content: post.content, group: group.id }
  let left = false
  let finishGroups!: (value: Response) => void
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/membership/') && options.method === 'DELETE') { left = true; return new Response(null, { status: 204 }) }
    if (url.endsWith('/groups/')) return left ? new Promise<Response>(resolve => { finishGroups = resolve }) : json([memberGroup])
    if (url.endsWith('/posts/')) return json(left ? [] : [post])
    if (url.endsWith('/reports/')) return json(left ? [] : [report])
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  const view = render(<CollaborationRoutes section="communities" username="bob" />)
  await screen.findByRole('button', { name: group.name })
  fireEvent.click(screen.getByRole('button', { name: 'Review reports' }))
  await screen.findByText(post.content)
  fireEvent.click(screen.getByRole('button', { name: 'Leave community' }))
  await waitFor(() => expect(screen.queryByText(post.content)).not.toBeInTheDocument())
  expect(screen.queryByRole('button', { name: group.name })).not.toBeInTheDocument()
  view.rerender(<CollaborationRoutes section="discussions" username="bob" />)
  expect(screen.queryByText(post.content)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: post.title })).not.toBeInTheDocument()
  await act(async () => finishGroups(json({ detail: 'Retry later.' }, 503)))
  expect(await screen.findByRole('alert')).toHaveTextContent('Retry later.')
  expect(screen.queryByText(post.content)).not.toBeInTheDocument()
})

it('does not restore a departed private group from a read started before leaving', async () => {
  let reads = 0
  let finishOldRead!: (value: Response) => void
  let finishCurrentRead!: (value: Response) => void
  const memberGroup = { ...group, role: 'member' as const }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/membership/')) return new Response(null, { status: 204 })
    if (++reads === 1) return json([memberGroup])
    return new Promise<Response>(resolve => {
      if (reads === 2) finishOldRead = resolve
      else finishCurrentRead = resolve
    })
  }))
  const changed = vi.fn()
  const { result } = renderHook(() => useCommunities(true, changed))
  await waitFor(() => expect(result.current.communities).toEqual([memberGroup]))
  act(() => result.current.retry())
  await waitFor(() => expect(reads).toBe(2))
  let leaving!: Promise<boolean>
  act(() => { leaving = result.current.toggleMembership(group.id) })
  await waitFor(() => expect(reads).toBe(3))
  expect(changed).toHaveBeenCalledWith(memberGroup)
  expect(result.current.communities).toEqual([])
  await act(async () => finishOldRead(json([memberGroup])))
  expect(result.current.communities).toEqual([])
  await act(async () => { finishCurrentRead(json([])); await leaving })
  expect(result.current.communities).toEqual([])
})
