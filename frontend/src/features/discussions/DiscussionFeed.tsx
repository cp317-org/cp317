import { Button } from '../../shared/components/Button'
import type { Community } from '../communities'
import { DiscussionPost } from './DiscussionPost'
import { selectDiscussions } from './selectors'
import type { DiscussionsModel } from './useDiscussions'

type Props = {
  model: DiscussionsModel
  communities: Community[]
  search: string
  communityId?: string
  openPost: (id: string) => void
  openCommunity: (id: string) => void
}

export function DiscussionFeed({ model, communities, search, communityId, openPost, openCommunity }: Props) {
  const { posts, filter, setFilter, sort, likePost } = model
  const visiblePosts = selectDiscussions(posts, communities, search, filter, sort, communityId)
  return <>
    <div className="discussion-filters" aria-label="Filter discussions">
      {['All Discussions', 'Study Question', 'General Discussion', 'Resource Sharing', 'My Communities'].map(value => (
        <Button className="button quiet" aria-pressed={filter === value} key={value} onClick={() => setFilter(value)}>{value}</Button>
      ))}
    </div>
    <p className="text-muted">{visiblePosts.length} discussions</p>
    <div className="discussion-feed">
      {visiblePosts.map(post => <DiscussionPost
        key={post.id}
        post={post}
        community={communities.find(community => community.id === post.communityId)}
        open={() => openPost(post.id)}
        openCommunity={() => openCommunity(post.communityId)}
        like={() => likePost(post.id)}
      />)}
      {!visiblePosts.length && <p className="empty-state">No discussions here yet. Try another filter or start a post.</p>}
    </div>
  </>
}
