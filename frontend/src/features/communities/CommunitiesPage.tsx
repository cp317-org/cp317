import { SearchToolbar } from '../../shared/components/SearchToolbar'
import { CommunityCard } from './CommunityCard'
import { selectCommunities } from './selectors'
import type { CommunitiesModel } from './useCommunities'

export function CommunitiesPage({ model, search, onSearch, openCommunity }: {
  model: CommunitiesModel
  search: string
  onSearch: (search: string) => void
  openCommunity: (id: string) => void
}) {
  const { communities, filter, setFilter, toggleMembership } = model
  const visibleCommunities = selectCommunities(communities, search, filter)
  return <>
    <SearchToolbar section="communities" placeholder="Search communities…" search={search} onSearch={onSearch}>
      <label>Show<select aria-label="Filter communities" value={filter} onChange={event => setFilter(event.target.value)}>
        {['All communities', 'Joined communities', ...new Set(communities.map(community => community.category))].map(value => <option key={value}>{value}</option>)}
      </select></label>
    </SearchToolbar>
    <div className="community-list">
      {visibleCommunities.map(community => <CommunityCard key={community.id} community={community}
        open={() => openCommunity(community.id)} join={() => toggleMembership(community.id)} />)}
      {!visibleCommunities.length && <p className="empty-state">No communities match. Try another search or create a community.</p>}
    </div>
  </>
}
