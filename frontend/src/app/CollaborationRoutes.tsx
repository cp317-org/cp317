import { Button } from '../shared/components/Button'
import { useEffect, useRef, useState } from 'react'
import { ModerationPanel } from '../features/discussions/ModerationPanel'
import { Icon } from '../shared/components/Icon'
import { DiscussionsPage, DiscussionPage, CreatePostModal, useDiscussions } from '../features/discussions'
import { CommunitiesPage, CommunityPage, CreateCommunityModal, useCommunities } from '../features/communities'

type Props = { active?: boolean; section: 'discussions' | 'communities'; username?: string; onReturnToNote?: () => void }

/** Preserves the existing state-based navigation; feature modules own their data and UI. */
export function CollaborationRoutes({ section, username, active = true, onReturnToNote }: Props) {
  const Heading = active ? 'h1' : 'h2'
  const discussions = useDiscussions(active)
  const [reviewing, setReviewing] = useState(false)
  const communities = useCommunities(active, group => {
    const leavingPrivateGroup = group.visibility === 'private' && group.joined
    discussions.refreshGroupAccess(group.id, leavingPrivateGroup)
    if (leavingPrivateGroup) setReviewing(false)
  })
  const [moderationRevision, setModerationRevision] = useState(0)
  const [modalGroupId, setModalGroupId] = useState<string | undefined>()
  const [selectedPost, setSelectedPost] = useState('')
  const [selectedCommunity, setSelectedCommunity] = useState('')
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<'post' | 'question' | 'community' | null>(null)
  const [previousSection, setPreviousSection] = useState(section)
  const main = useRef<HTMLElement>(null)
  const previousPage = useRef('')
  const page = `${section}:${selectedCommunity}:${selectedPost}`
  useEffect(() => {
    if (active && previousPage.current && previousPage.current !== page) main.current?.focus()
    previousPage.current = page
  }, [active, page])

  if (previousSection !== section) {
    setPreviousSection(section)
    setSelectedPost('')
    setSelectedCommunity('')
    setSearch('')
    setReviewing(false)
  }

  const community = communities.communities.find(item => item.id === selectedCommunity)
  const post = discussions.posts.find(item => item.id === selectedPost)
  const postingCommunity = community ?? communities.communities.find(item => item.id === post?.communityId)
  const restricted = Boolean((community || post?.communityId) && !postingCommunity?.can_post)
  function openPostModal(kind: 'post' | 'question') {
    setModalGroupId(postingCommunity?.id)
    setModal(kind)
  }
  const browsingCommunities = section === 'communities' && !community && !post

  function openCommunity(id: string) {
    setSelectedCommunity(id)
    setSelectedPost('')
    setSearch('')
    discussions.setFilter('All Discussions')
  }

  const feed = <DiscussionsPage model={discussions} communities={communities.communities}
    search={search} onSearch={setSearch} section={section} communityId={community?.id}
    currentUsername={username} loading={discussions.loading} error={discussions.error} retry={discussions.retry}
    openPost={setSelectedPost} openCommunity={openCommunity} />

  return <main ref={main} id={active ? 'main' : undefined} tabIndex={-1} className="community-hub">
    <div className="community-title">
      <div>
        <Heading>{post ? 'Discussion' : community ? 'Community' : section === 'discussions' ? 'Discussions' : 'Communities'}</Heading>
        <p className="text-muted">{post ? 'Keep the conversation going.' : section === 'discussions' ? 'Ask, share, and work through it together.' : 'Find your course. Meet your study group.'}</p>
      </div>
      <div className="community-actions">
        <Button onClick={() => setReviewing(value => !value)}>{reviewing ? 'Close report review' : 'Review reports'}</Button>
        <Button className={browsingCommunities ? 'button primary' : 'button secondary'} disabled={communities.loading} onClick={() => setModal('community')}><Icon name="communities" />Create Community</Button>
        {!restricted && <>
          <Button className="button secondary" onClick={() => openPostModal('question')}><Icon name="question" />Ask a Question</Button>
          <Button className={browsingCommunities ? 'button secondary' : 'button primary'} onClick={() => openPostModal('post')}><Icon name="plus" />Create Post</Button>
        </>}
      </div>
    </div>
    {reviewing && <ModerationPanel changed={() => { discussions.retry(); setModerationRevision(value => value + 1) }} />}
    {communities.error && <p className="error" role="alert">{communities.error} <Button onClick={communities.retry}>Retry communities</Button></p>}
    {communities.loading && <p role="status">Loading communities…</p>}
    {(post || community) && <div className="community-actions">
      <Button className="button quiet" onClick={() => {
        if (post) setSelectedPost('')
        else setSelectedCommunity('')
        setSearch('')
      }}>← Back to {post && community ? community.name : section}</Button>
      {post && onReturnToNote && <Button onClick={onReturnToNote}>Return to note</Button>}
    </div>}

    {post ? <DiscussionPage post={post} community={communities.communities.find(item => item.id === post.communityId)} model={discussions} openCommunity={openCommunity} currentUsername={username} refreshVersion={moderationRevision} />
      : community ? <CommunityPage community={community} busy={communities.busy} changed={communities.retry} join={() => { void communities.toggleMembership(community.id) }}>{feed}</CommunityPage>
        : section === 'communities' ? <CommunitiesPage model={communities} search={search} onSearch={setSearch} openCommunity={openCommunity} />
          : feed}

    {(modal === 'post' || modal === 'question') && <CreatePostModal audience={postingCommunity ? `${postingCommunity.name} · ${postingCommunity.visibility === 'private' ? 'Members only' : 'Public community'}` : 'General discussions · All signed-in students'} question={modal === 'question'} close={() => setModal(null)} submit={async input => {
      const created = await discussions.createPost(input, modalGroupId)
      setSelectedPost(created.id)
      setModal(null)
    }} />}
    {modal === 'community' && <CreateCommunityModal close={() => setModal(null)} submit={async input => {
      const created = await communities.createCommunity(input)
      openCommunity(created.id)
      setModal(null)
    }} />}
  </main>
}
