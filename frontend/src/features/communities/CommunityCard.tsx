import { Button } from '../../shared/components/Button'
import { Icon } from '../../shared/components/Icon'
import { Tags } from '../../shared/components/Tags'
import type { Community } from './types'

export function CommunityCard({ community: c, open, join }: { community: Community; open?: () => void; join: () => void }) {
  return <article className="community-card">{c.image && <img src={c.image} className="community-image" alt="" />}<div className="post-context"><span>{c.category}</span><span className="visibility-label">{c.visibility === 'Private' && <Icon name="lock" />}{c.visibility === 'Private' ? 'Private · Membership restricted' : 'Public'}</span></div><h2>{open ? <button className="post-title" onClick={open}>{c.name}</button> : c.name}</h2><p>{c.description}</p><Tags tags={c.tags} /><div className="community-card-footer"><span>{c.members} members</span><Button className="button secondary" disabled={c.visibility === 'Private' && !c.joined} onClick={join}>{c.joined ? 'Leave community' : c.visibility === 'Private' ? 'Restricted' : 'Join community'}</Button>{open && <Button className="button quiet" onClick={open}>View community →</Button>}</div></article>
}
