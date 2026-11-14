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
  currentUsername?: string
  openPost: (id: string) => void
  openCommunity: (id: string) => void
}

export function DiscussionFeed({ model, communities, search, communityId, currentUsername, openPost, openCommunity }: Props) {
  const { posts, filter, setFilter } = model
  const visiblePosts = selectDiscussions(posts, communities, search, filter, communityId)

  return <>
    <div className="discussion-filters" aria-label="Filter discussions">
      {['All Discussions', 'Study Question', 'General Discussion', 'Resource Sharing'].map(value => (
        <Button className="button quiet" aria-pressed={filter === value} key={value} onClick={() => setFilter(value)}>{value}</Button>
      ))}
    </div>
    <p className="text-muted">{visiblePosts.length} discussions</p>
    <div className="discussion-feed">
      {visiblePosts.map(post => <DiscussionPost
        key={post.id}
        post={post}
        currentUsername={currentUsername}
        community={communities.find(community => community.id === post.communityId)}
        open={() => openPost(post.id)}
        openCommunity={() => openCommunity(post.communityId)}
        onVote={model.votePost}
        onDelete={model.deletePost}
        busy={Boolean(model.busyPostId)}
        error={model.postActionError?.id === post.id ? model.postActionError.message : ''}
      />)}
      {!visiblePosts.length && <p className="empty-state">No discussions here yet. Try another filter or start a post.</p>}
    </div>
  </>
}
