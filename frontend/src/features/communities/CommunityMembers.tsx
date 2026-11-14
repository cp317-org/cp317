import { useEffect, useState } from 'react'
import { addGroupMember, changeGroupRole, listGroupMembers, removeGroupMember } from '../../shared/api/forum-client'
import type { GroupMember, GroupRole } from '../../shared/api/forum-client'
import { Button } from '../../shared/components/Button'
import type { Community } from './types'

export function CommunityMembers({ community, changed }: { community: Community; changed: () => void }) {
  const [members, setMembers] = useState<GroupMember[]>([])
  const [username, setUsername] = useState('')
  const [role, setRole] = useState<GroupRole>('member')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let current = true
    setError('')
    void listGroupMembers(community.id).then(items => { if (current) setMembers(items) })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load members.') })
    return () => { current = false }
  }, [community.id, revision])
  async function update(action: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setError('')
    try { await action(); setRevision(value => value + 1); changed() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update membership.') }
    finally { setBusy(false) }
  }
  return <section className="post-comments"><h2>Members</h2>
    {error && <p className="error" role="alert">{error} <Button onClick={() => setRevision(value => value + 1)}>Retry members</Button></p>}
    <ul className="member-list">{members.map(member => <li key={member.id}>
      <strong>{member.username}</strong>
      {community.role === 'owner' && member.role !== 'owner' ? <>
        <label>Role for {member.username}<select value={member.role} disabled={busy} onChange={event => void update(() => changeGroupRole(community.id, member.id, event.target.value as GroupRole))}>
          {['member', 'moderator', 'co-owner'].map(value => <option key={value}>{value}</option>)}
        </select></label>
        <Button disabled={busy} onClick={() => void update(() => removeGroupMember(community.id, member.id))}>Remove {member.username}</Button>
      </> : <span>{member.role}</span>}
    </li>)}</ul>
    {community.role === 'owner' && <form className="community-form" onSubmit={event => {
      event.preventDefault()
      void update(async () => { await addGroupMember(community.id, username.trim(), role); setUsername('') })
    }}>
      <label>Member username<input required maxLength={150} disabled={busy} value={username} onChange={event => setUsername(event.target.value)} /></label>
      <label>New member role<select disabled={busy} value={role} onChange={event => setRole(event.target.value as GroupRole)}>{['member', 'moderator', 'co-owner'].map(value => <option key={value}>{value}</option>)}</select></label>
      <Button disabled={busy || !username.trim()}>Add member</Button>
    </form>}
  </section>
}
