import { useState } from 'react'
import { Markdown } from '../Markdown'
import { Icon } from '../Icon'
import { CreateCommunityModal, CreatePostModal } from './Forms'
import { initialCommunities, initialPosts } from './data'
import type { Community, Post, Reply } from './data'
import './community.css'
const dateLabel = (date: string) => new Date(date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
function Avatar({ name }: { name: string }) { return <span className="student-avatar" aria-label={`${name} avatar`}>{name.split(' ').map(word => word[0]).slice(0, 2).join('')}</span> }
function Tags({ tags }: { tags: string[] }) { return <div className="community-tags">{tags.map(tag => <span key={tag}>#{tag}</span>)}</div> }
export function DiscussionPost({ post, community, full, open, openCommunity, like }: { post: Post; community?: Community; full?: boolean; open: () => void; openCommunity: () => void; like: () => void }) {
  return <article className={`discussion-post${full ? ' discussion-detail' : ''}`}><div className="post-author"><Avatar name={post.author} /><strong>{post.author}</strong><time dateTime={post.date}>{dateLabel(post.date)}</time></div>
    <div className="post-context"><span className={post.category === 'Study Question' ? 'question-label' : ''}>{post.category === 'Study Question' && <Icon name="question" />}{post.category}</span>{post.course && <span>{post.course}</span>}{community && <button className="text-button" onClick={openCommunity}>{community.name}</button>}</div>
    {full ? <h2 className="discussion-detail-title">{post.title}</h2> : <h2><button className="post-title" onClick={open}>{post.title}</button></h2>}
    {full ? <div className="markdown-preview"><Markdown>{post.body}</Markdown></div> : <p className="post-excerpt">{post.body}</p>}<Tags tags={post.tags} />
    <div className="post-actions"><button className="button quiet" aria-pressed={post.liked} onClick={like}><Icon name="up" />{post.likes} <span className="sr-only">Upvote {post.title}</span></button><button className="button quiet" onClick={open}>{post.replies.length} {post.replies.length === 1 ? 'reply' : 'replies'}{!full && ' · Open discussion'}</button></div>
  </article>
}
function PostComments({ replies, respond, like }: { replies: Reply[]; respond: (body: string) => void; like: (id: string) => void }) {
  const [body, setBody] = useState('')
  return <section className="post-comments"><h2>Responses ({replies.length})</h2>{replies.length === 0 && <p className="text-muted">No responses yet. Help start the discussion.</p>}{replies.map(reply => <article className="post-response" key={reply.id}><div className="post-author"><Avatar name={reply.author} /><strong>{reply.author}</strong><time dateTime={reply.date}>{dateLabel(reply.date)}</time></div><p>{reply.body}</p><button className="button quiet" aria-pressed={reply.liked} aria-label={`Upvote response by ${reply.author}`} onClick={() => like(reply.id)}><Icon name="up" />{reply.likes} · Helpful</button></article>)}<form className="community-form" onSubmit={event => { event.preventDefault(); if (body.trim()) { respond(body.trim()); setBody('') } }}><label>Your response<textarea required rows={4} value={body} maxLength={10000} onChange={event => setBody(event.target.value)} /></label><button className="button primary" disabled={!body.trim()}>Submit response</button></form></section>
}
function CommunityCard({ community: c, open, join }: { community: Community; open?: () => void; join: () => void }) {
  return <article className="community-card">{c.image && <img src={c.image} className="community-image" alt="" />}<div className="post-context"><span>{c.category}</span><span className="visibility-label">{c.visibility === 'Private' && <Icon name="lock" />}{c.visibility === 'Private' ? 'Private · Membership restricted' : 'Public'}</span></div><h2>{open ? <button className="post-title" onClick={open}>{c.name}</button> : c.name}</h2><p>{c.description}</p><Tags tags={c.tags} /><div className="community-card-footer"><span>{c.members} members</span><button className="button secondary" disabled={c.visibility === 'Private' && !c.joined} onClick={join}>{c.joined ? 'Leave community' : c.visibility === 'Private' ? 'Restricted' : 'Join community'}</button>{open && <button className="button quiet" onClick={open}>View community →</button>}</div></article>
}
export function CommunityHub({ section, username, active = true }: { active?: boolean; section: 'discussions' | 'communities'; username?: string }) {
  const Heading = active ? 'h1' : 'h2'
  const [posts, setPosts] = useState<Post[]>(initialPosts)
  const [communities, setCommunities] = useState<Community[]>(initialCommunities)
  const [selectedPost, setSelectedPost] = useState('')
  const [selectedCommunity, setSelectedCommunity] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All Discussions')
  const [communityFilter, setCommunityFilter] = useState('All communities')
  const [sort, setSort] = useState('Recent')
  const [modal, setModal] = useState<'post' | 'question' | 'community' | null>(null)
  const [previousSection, setPreviousSection] = useState(section)
  if (previousSection !== section) { setPreviousSection(section); setSelectedPost(''); setSelectedCommunity(''); setSearch('') }
  const community = communities.find(c => c.id === selectedCommunity)
  const post = posts.find(p => p.id === selectedPost)
  const restricted = community?.visibility === 'Private' && !community.joined
  const visibleCommunities = communities.filter(c => (communityFilter === 'All communities' || (communityFilter === 'Joined communities' ? c.joined : c.category === communityFilter)) && `${c.name} ${c.description} ${c.tags.join(' ')}`.toLowerCase().includes(search.toLowerCase().trim()))
  const visiblePosts = posts.filter(p => {
    const c = communities.find(item => item.id === p.communityId)
    return (!c || c.visibility === 'Public' || c.joined) && (!community || p.communityId === community.id) && (filter === 'All Discussions' || (filter === 'My Communities' ? c?.joined : p.category === filter)) && `${p.title} ${p.body} ${p.author} ${p.course} ${p.tags.join(' ')} ${c?.name ?? ''}`.toLowerCase().includes(search.toLowerCase().trim())
  }).sort((a, b) => sort === 'Most Popular' ? b.likes - a.likes || Date.parse(b.date) - Date.parse(a.date) : Date.parse(b.date) - Date.parse(a.date))
  const updatePost = (id: string, update: (p: Post) => Post) => setPosts(current => current.map(p => p.id === id ? update(p) : p))
  const join = (id: string) => setCommunities(current => current.map(c => c.id === id && (c.visibility === 'Public' || c.joined) ? { ...c, joined: !c.joined, members: c.members + (c.joined ? -1 : 1) } : c))
  const openCommunity = (id: string) => { setSelectedCommunity(id); setSelectedPost(''); setSearch(''); setFilter('All Discussions') }
  return <main id={active ? 'main' : undefined} tabIndex={-1} className="community-hub"><div className="community-title"><div><Heading>{post ? 'Discussion' : community ? 'Community' : section === 'discussions' ? 'Discussions' : 'Communities'}</Heading><p className="text-muted">{post ? 'Keep the conversation going.' : section === 'discussions' ? 'Ask, share, and work through it together.' : 'Find your course. Meet your study group.'}</p></div><div className="community-actions"><button className={section === 'communities' && !community && !post ? 'button primary' : 'button secondary'} onClick={() => setModal('community')}><Icon name="communities" />Create Community</button>{!restricted && <><button className="button secondary" onClick={() => setModal('question')}><Icon name="question" />Ask a Question</button><button className={section === 'communities' && !community && !post ? 'button secondary' : 'button primary'} onClick={() => setModal('post')}><Icon name="plus" />Create Post</button></>}</div></div>
    <p className="community-demo">Community preview · Sample data. Changes reset on reload.</p>
    {(post || community) && <button className="button quiet" onClick={() => { if (post) setSelectedPost(''); else setSelectedCommunity(''); setSearch('') }}>← Back to {post && community ? community.name : section}</button>}
    {post ? <><DiscussionPost post={post} community={communities.find(c => c.id === post.communityId)} full open={() => document.getElementById('responses')?.scrollIntoView()} openCommunity={() => openCommunity(post.communityId)} like={() => updatePost(post.id, p => ({ ...p, liked: !p.liked, likes: p.likes + (p.liked ? -1 : 1) }))} /><div id="responses"><PostComments key={post.id} replies={post.replies} respond={body => updatePost(post.id, p => ({ ...p, replies: [...p.replies, { id: crypto.randomUUID(), author: username || 'You', body, date: new Date().toISOString(), likes: 0, liked: false }] }))} like={id => updatePost(post.id, p => ({ ...p, replies: p.replies.map(r => r.id === id ? { ...r, liked: !r.liked, likes: r.likes + (r.liked ? -1 : 1) } : r) }))} /></div></> : <>
    {community && <CommunityCard community={community} join={() => join(community.id)} />}
    {restricted ? <p className="empty-state">This is a private community. Only members can view its discussions. Membership requests are not available in this preview.</p> : <><div className="community-toolbar"><label className="community-search"><span className="sr-only">Search {section}</span><input type="search" placeholder={community || section === 'discussions' ? 'Search discussions, courses, or tags…' : 'Search communities…'} value={search} onChange={event => setSearch(event.target.value)} /></label>{section === 'communities' && !community ? <label>Show<select aria-label="Filter communities" value={communityFilter} onChange={e => setCommunityFilter(e.target.value)}>{['All communities', 'Joined communities', ...new Set(communities.map(c => c.category))].map(value => <option key={value}>{value}</option>)}</select></label> : <label>Sort<select value={sort} onChange={event => setSort(event.target.value)}><option>Recent</option><option>Most Popular</option></select></label>}</div>
    {section === 'communities' && !community ? <div className="community-list">{visibleCommunities.map(c => <CommunityCard key={c.id} community={c} open={() => openCommunity(c.id)} join={() => join(c.id)} />)}{!visibleCommunities.length && <p className="empty-state">No communities match. Try another search or create a community.</p>}</div> : <><div className="discussion-filters" aria-label="Filter discussions">{['All Discussions', 'Study Question', 'General Discussion', 'Resource Sharing', 'My Communities'].map(value => <button className="button quiet" aria-pressed={filter === value} key={value} onClick={() => setFilter(value)}>{value}</button>)}</div><p className="text-muted">{visiblePosts.length} discussions</p><div className="discussion-feed">{visiblePosts.map(p => <DiscussionPost key={p.id} post={p} community={communities.find(c => c.id === p.communityId)} open={() => setSelectedPost(p.id)} openCommunity={() => openCommunity(p.communityId)} like={() => updatePost(p.id, item => ({ ...item, liked: !item.liked, likes: item.likes + (item.liked ? -1 : 1) }))} />)}{!visiblePosts.length && <p className="empty-state">No discussions here yet. Try another filter or start a post.</p>}</div></>}
    </>}
    </>}
    {(modal === 'post' || modal === 'question') && <CreatePostModal question={modal === 'question'} communityId={community?.id ?? ''} communities={communities} close={() => setModal(null)} submit={value => { const created: Post = { ...value, id: crypto.randomUUID(), author: username || 'You', date: new Date().toISOString(), likes: 0, liked: false, replies: [] }; setPosts(current => [created, ...current]); setSelectedCommunity(''); setSelectedPost(created.id); setModal(null) }} />}
    {modal === 'community' && <CreateCommunityModal close={() => setModal(null)} submit={value => { const created: Community = { ...value, id: crypto.randomUUID(), members: 1, joined: true }; setCommunities(current => [...current, created]); openCommunity(created.id); setModal(null) }} />}
  </main>
}
