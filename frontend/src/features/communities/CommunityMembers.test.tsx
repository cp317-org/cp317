import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { CommunityMembers } from './CommunityMembers'
import type { Community } from './types'
import type { GroupMember } from '../../shared/api/forum-client'
const group: Community = { id: '11111111-1111-4111-8111-111111111111', name: 'Team', description: '', tags: [], visibility: 'private', joined: true, member_count: 1, role: 'owner', owner_username: 'alice', created_at: '2026-11-12T12:00:00Z', can_post: true, can_view_members: true }
const owner: GroupMember = { id: 'owner-id', username: 'alice', role: 'owner' }
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
beforeEach(() => vi.unstubAllGlobals())
it('lets the owner add a moderator, change their role, and remove them using server records', async () => {
  let members: GroupMember[] = [owner]
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'POST') {
      const body = JSON.parse(String(options.body)) as { username: string; role: GroupMember['role'] }
      const member = { id: 'new-member-id', ...body }; members = [...members, member]; return json(member)
    }
    if (options.method === 'PATCH') { members[1] = { ...members[1], role: 'member' }; return json(members[1]) }
    if (options.method === 'DELETE') { members = [owner]; return new Response(null, { status: 204 }) }
    return json(members)
  })
  vi.stubGlobal('fetch', fetch)
  const changed = vi.fn()
  render(<CommunityMembers community={group} changed={changed} />)
  await screen.findByText('alice')
  fireEvent.change(screen.getByLabelText('Member username'), { target: { value: 'bob' } })
  fireEvent.change(screen.getByLabelText('New member role'), { target: { value: 'moderator' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add member' }))
  expect(await screen.findByLabelText('Role for bob')).toHaveValue('moderator')
  fireEvent.change(screen.getByLabelText('Role for bob'), { target: { value: 'member' } })
  await waitFor(() => expect(screen.getByLabelText('Role for bob')).toHaveValue('member'))
  fireEvent.click(screen.getByRole('button', { name: 'Remove bob' }))
  await waitFor(() => expect(screen.queryByText('bob')).not.toBeInTheDocument())
  expect(changed).toHaveBeenCalledTimes(3)
  expect(screen.queryByRole('button', { name: 'Remove alice' })).not.toBeInTheDocument()
})
it('shows members without role or removal controls to ordinary members', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json([owner])))
  render(<CommunityMembers community={{ ...group, role: 'member' }} changed={vi.fn()} />)
  await screen.findByText('alice')
  expect(screen.queryByLabelText('Member username')).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})
