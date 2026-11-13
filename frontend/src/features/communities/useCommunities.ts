import { useState } from 'react'
import type { Community, CommunityInput } from './types'

export function useCommunities() {
  const [communities, setCommunities] = useState<Community[]>([])
  const [filter, setFilter] = useState('All communities')

  function toggleMembership(id: string) {
    setCommunities(current => current.map(community => community.id === id && (community.visibility === 'Public' || community.joined)
      ? { ...community, joined: !community.joined, members: community.members + (community.joined ? -1 : 1) }
      : community))
  }

  function createCommunity(input: CommunityInput) {
    const community: Community = { ...input, id: crypto.randomUUID(), members: 1, joined: true }
    setCommunities(current => [...current, community])
    return community
  }

  return { communities, filter, setFilter, toggleMembership, createCommunity }
}
export type CommunitiesModel = ReturnType<typeof useCommunities>
