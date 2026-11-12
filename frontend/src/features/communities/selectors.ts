import type { Community } from './types'

export function selectCommunities(communities: Community[], search: string, filter: string) {
  return communities.filter(community => (filter === 'All communities' || (filter === 'Joined communities' ? community.joined : community.category === filter))
    && `${community.name} ${community.description} ${community.tags.join(' ')}`.toLowerCase().includes(search.toLowerCase().trim()))
}
