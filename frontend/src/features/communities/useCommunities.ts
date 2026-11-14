import { useEffect, useRef, useState } from 'react'
import { createGroup, joinGroup, leaveGroup, listGroups } from '../../shared/api/forum-client'
import type { Community, CommunityInput } from './types'

export function useCommunities(active = true, membershipChanged?: (community: Community) => void) {
  const [communities, setCommunities] = useState<Community[]>([])
  const [filter, setFilter] = useState('All communities')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const loadRequest = useRef(0)
  const retry = () => setRevision(value => value + 1)
  useEffect(() => {
    if (!active) return
    let current = true
    const requestId = ++loadRequest.current
    setLoading(true); setError('')
    void listGroups().then(items => { if (current && requestId === loadRequest.current) setCommunities(items) })
      .catch(reason => { if (current && requestId === loadRequest.current) setError(reason instanceof Error ? reason.message : 'Could not load communities.') })
      .finally(() => { if (current && requestId === loadRequest.current) setLoading(false) })
    return () => { current = false }
  }, [active, revision])

  async function toggleMembership(id: string) {
    const community = communities.find(item => item.id === id)
    if (!community || busy) return false
    let requestId: number | undefined
    setBusy(true); setError('')
    try {
      if (community.joined) await leaveGroup(id)
      else await joinGroup(id)
      requestId = ++loadRequest.current
      if (community.joined && community.visibility === 'private') setCommunities(items => items.filter(item => item.id !== id))
      membershipChanged?.(community)
      setLoading(true)
      const groups = await listGroups()
      if (requestId === loadRequest.current) setCommunities(groups)
      return true
    } catch (reason) {
      if (requestId === undefined || requestId === loadRequest.current) setError(reason instanceof Error ? reason.message : 'Could not update membership.')
      return false
    } finally {
      if (requestId === loadRequest.current) setLoading(false)
      setBusy(false)
    }
  }

  async function createCommunity(input: CommunityInput) {
    const community = await createGroup(input)
    loadRequest.current += 1
    setLoading(false)
    setCommunities(current => [...current.filter(item => item.id !== community.id), community])
    return community
  }
  return { communities, filter, setFilter, toggleMembership, createCommunity, loading, error, busy, retry }
}
export type CommunitiesModel = ReturnType<typeof useCommunities>
