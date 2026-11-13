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
  currentUsername?: string
  loading: boolean
  error: string
  retry: () => void
  openPost: (id: string) => void
  openCommunity: (id: string) => void
}

export function DiscussionsPage({ model, communities, search, onSearch, section, communityId, currentUsername, loading, error, retry, openPost, openCommunity }: Props) {
  return <>
    <SearchToolbar section={section} placeholder="Search discussions, courses, or tags…" search={search} onSearch={onSearch} />
    {loading ? <p className="loading-state" role="status">Loading discussions…</p>
      : error ? <div className="error" role="alert">{error} <button type="button" className="button secondary" onClick={retry}>Retry discussions</button></div>
        : <DiscussionFeed model={model} communities={communities} search={search} communityId={communityId} currentUsername={currentUsername} openPost={openPost} openCommunity={openCommunity} />}
  </>
}
