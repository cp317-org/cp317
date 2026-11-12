import { Button } from '../shared/components/Button'
import { useState } from 'react'
import { Icon } from '../shared/components/Icon'
import { DiscussionsPage, DiscussionPage, CreatePostModal, useDiscussions } from '../features/discussions'
import { CommunitiesPage, CommunityPage, CreateCommunityModal, useCommunities } from '../features/communities'

type Props = { active?: boolean; section: 'discussions' | 'communities'; username?: string }

/** Preserves the existing state-based navigation; feature modules own their data and UI. */
export function CollaborationRoutes({ section, username, active = true }: Props) {
  const Heading = active ? 'h1' : 'h2'
  const discussions = useDiscussions(username)
  const communities = useCommunities()
  const [selectedPost, setSelectedPost] = useState('')
  const [selectedCommunity, setSelectedCommunity] = useState('')
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<'post' | 'question' | 'community' | null>(null)
  const [previousSection, setPreviousSection] = useState(section)

  if (previousSection !== section) {
    setPreviousSection(section)
    setSelectedPost('')
    setSelectedCommunity('')
    setSearch('')
  }

  const community = communities.communities.find(item => item.id === selectedCommunity)
  const post = discussions.posts.find(item => item.id === selectedPost)
  const restricted = community?.visibility === 'Private' && !community.joined
  const browsingCommunities = section === 'communities' && !community && !post

  function openCommunity(id: string) {
    setSelectedCommunity(id)
    setSelectedPost('')
    setSearch('')
    discussions.setFilter('All Discussions')
  }

  const feed = <DiscussionsPage model={discussions} communities={communities.communities}
    search={search} onSearch={setSearch} section={section} communityId={community?.id}
    openPost={setSelectedPost} openCommunity={openCommunity} />

  return <main id={active ? 'main' : undefined} tabIndex={-1} className="community-hub">
    <div className="community-title">
      <div>
        <Heading>{post ? 'Discussion' : community ? 'Community' : section === 'discussions' ? 'Discussions' : 'Communities'}</Heading>
        <p className="text-muted">{post ? 'Keep the conversation going.' : section === 'discussions' ? 'Ask, share, and work through it together.' : 'Find your course. Meet your study group.'}</p>
      </div>
      <div className="community-actions">
        <Button className={browsingCommunities ? 'button primary' : 'button secondary'} onClick={() => setModal('community')}><Icon name="communities" />Create Community</Button>
        {!restricted && <>
          <Button className="button secondary" onClick={() => setModal('question')}><Icon name="question" />Ask a Question</Button>
          <Button className={browsingCommunities ? 'button secondary' : 'button primary'} onClick={() => setModal('post')}><Icon name="plus" />Create Post</Button>
        </>}
      </div>
    </div>
    <p className="community-demo">Community preview · Sample data. Changes reset on reload.</p>
    {(post || community) && <Button className="button quiet" onClick={() => {
      if (post) setSelectedPost('')
      else setSelectedCommunity('')
      setSearch('')
    }}>← Back to {post && community ? community.name : section}</Button>}

    {post ? <DiscussionPage post={post} community={communities.communities.find(item => item.id === post.communityId)} model={discussions} openCommunity={openCommunity} />
      : community ? <CommunityPage community={community} join={() => communities.toggleMembership(community.id)}>{feed}</CommunityPage>
        : section === 'communities' ? <CommunitiesPage model={communities} search={search} onSearch={setSearch} openCommunity={openCommunity} />
          : feed}

    {(modal === 'post' || modal === 'question') && <CreatePostModal question={modal === 'question'} communityId={community?.id ?? ''} communities={communities.communities} close={() => setModal(null)} submit={input => {
      const created = discussions.createPost(input)
      setSelectedCommunity('')
      setSelectedPost(created.id)
      setModal(null)
    }} />}
    {modal === 'community' && <CreateCommunityModal close={() => setModal(null)} submit={input => {
      const created = communities.createCommunity(input)
      openCommunity(created.id)
      setModal(null)
    }} />}
  </main>
}
