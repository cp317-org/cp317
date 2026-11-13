import type { Community } from '../communities'
import type { Post } from './types'

export function selectDiscussions(posts: Post[], communities: Community[], search: string, filter: string, communityId?: string) {
  return posts.filter(post => {
    const community = communities.find(item => item.id === post.communityId)
    return (!community || community.visibility === 'Public' || community.joined)
      && (!communityId || post.communityId === communityId)
      && (filter === 'All Discussions' || post.category === filter)
      && `${post.title} ${post.body} ${post.author} ${post.course} ${post.tags.join(' ')} ${community?.name ?? ''}`.toLowerCase().includes(search.toLowerCase().trim())
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
}
