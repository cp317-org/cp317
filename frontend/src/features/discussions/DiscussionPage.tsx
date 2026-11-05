import type { Community } from '../communities'
import { DiscussionPost } from './DiscussionPost'
import { PostComments } from './PostComments'
import type { Post } from './types'
import type { DiscussionsModel } from './useDiscussions'

export function DiscussionPage({ post, community, model, openCommunity }: {
  post: Post
  community?: Community
  model: DiscussionsModel
  openCommunity: (id: string) => void
}) {
  return <>
    <DiscussionPost post={post} community={community} full
      open={() => document.getElementById('responses')?.scrollIntoView()}
      openCommunity={() => openCommunity(post.communityId)}
      like={() => model.likePost(post.id)}
    />
    <div id="responses">
      <PostComments key={post.id} replies={post.replies}
        respond={body => model.respond(post.id, body)}
        like={id => model.likeReply(post.id, id)}
      />
    </div>
  </>
}
