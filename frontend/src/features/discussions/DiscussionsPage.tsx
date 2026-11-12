import { SearchToolbar } from '../../shared/components/SearchToolbar'
import type { Community } from '../communities'
import { DiscussionFeed } from './DiscussionFeed'
import type { DiscussionsModel } from './useDiscussions'

type Props = {
  model: DiscussionsModel
  communities: Community[]
  search: string
  onSearch: (search: string) => void
  section: 'discussions' | 'communities'
  communityId?: string
  openPost: (id: string) => void
  openCommunity: (id: string) => void
}

export function DiscussionsPage({ model, communities, search, onSearch, section, communityId, openPost, openCommunity }: Props) {
  return <>
    <SearchToolbar section={section} placeholder="Search discussions, courses, or tags…" search={search} onSearch={onSearch}>
      <label>Sort<select value={model.sort} onChange={event => model.setSort(event.target.value)}><option>Recent</option><option>Most Popular</option></select></label>
    </SearchToolbar>
    <DiscussionFeed model={model} communities={communities} search={search} communityId={communityId} openPost={openPost} openCommunity={openCommunity} />
  </>
}
