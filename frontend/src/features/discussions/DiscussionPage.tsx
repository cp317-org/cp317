import { useEffect } from 'react'
import { SharedResources } from './SharedResources'
import type { Community } from '../communities'
import { DiscussionPost } from './DiscussionPost'
import { PostComments } from './PostComments'
import type { Post } from './types'
import type { DiscussionsModel } from './useDiscussions'

export function DiscussionPage({ post, community, model, openCommunity, currentUsername, refreshVersion = 0 }: {
  post: Post
  community?: Community
  model: DiscussionsModel
  openCommunity: (id: string) => void
  currentUsername?: string
  refreshVersion?: number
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
      busy={Boolean(model.busyItemId)}
      error={model.actionError?.id === post.id ? model.actionError.message : ''}
    />
    <SharedResources key={post.id} forum={post.id} canUpload={!post.communityId || community?.can_post === true} username={currentUsername} refreshVersion={refreshVersion} />
    <div id="responses">
      <PostComments canRespond={!post.communityId || community?.can_post === true} key={post.id} replies={post.replies}
        respond={(parentId, body) => model.respond(post.id, body, parentId)}
        loading={model.commentsLoading} error={model.commentsError} retry={() => void model.loadComments(post.id)}
        currentUsername={currentUsername} busy={Boolean(model.busyItemId)} actionError={model.actionError}
        onVoteComment={(id, type) => { void model.voteComment(post.id, id, type) }}
        onDeleteComment={id => { void model.deleteComment(post.id, id) }}
      />
    </div>
  </>
}
