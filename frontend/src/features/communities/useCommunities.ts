import { useEffect, useState } from 'react'
import { createGroup, joinGroup, leaveGroup, listGroups } from '../../shared/api/forum-client'
import type { Community, CommunityInput } from './types'

export function useCommunities(active = true) {
  const [communities, setCommunities] = useState<Community[]>([])
  const [filter, setFilter] = useState('All communities')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const retry = () => setRevision(value => value + 1)
  useEffect(() => {
    if (!active) return
    let current = true
    setLoading(true); setError('')
    void listGroups().then(items => { if (current) setCommunities(items) })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load communities.') })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [active, revision])

  async function toggleMembership(id: string) {
    const community = communities.find(item => item.id === id)
    if (!community || busy) return false
    setBusy(true); setError('')
    try {
      if (community.joined) await leaveGroup(id)
      else await joinGroup(id)
      setCommunities(await listGroups())
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update membership.')
      return false
    } finally { setBusy(false) }
  }

  async function createCommunity(input: CommunityInput) {
    const community = await createGroup(input)
    setCommunities(current => [...current.filter(item => item.id !== community.id), community])
    return community
  }
  return { communities, filter, setFilter, toggleMembership, createCommunity, loading, error, busy, retry }
}
export type CommunitiesModel = ReturnType<typeof useCommunities>
