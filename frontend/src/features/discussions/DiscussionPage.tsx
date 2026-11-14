import { useEffect } from 'react'
import type { Community } from '../communities'
import { DiscussionPost } from './DiscussionPost'
import { PostComments } from './PostComments'
import type { Post } from './types'
import type { DiscussionsModel } from './useDiscussions'

export function DiscussionPage({ post, community, model, openCommunity, currentUsername }: {
  post: Post
  community?: Community
  model: DiscussionsModel
  openCommunity: (id: string) => void
  currentUsername?: string
}) {
  useEffect(() => { void model.loadComments(post.id) }, [post.id])

  return <>
    <DiscussionPost 
      post={post} 
      community={community} 
      full 
      currentUsername={currentUsername}
      open={() => document.getElementById('responses')?.scrollIntoView()}
      openCommunity={() => openCommunity(post.communityId)}
      onVote={model.votePost}
      onDelete={model.deletePost}
    />
    <div id="responses">
      <PostComments 
        key={post.id} 
        postId={post.id}
        replies={post.replies}
        respond={(parentId, body) => model.respond(post.id, body, parentId)}
        loading={model.commentsLoading} 
        error={model.commentsError} 
        retry={() => void model.loadComments(post.id)}
        currentUsername={currentUsername}
        onVoteComment={(commentId, type) => model.voteComment(post.id, commentId, type)}
        onDeleteComment={(commentId) => model.deleteComment(post.id, commentId)}
      />
    </div>
  </>
}