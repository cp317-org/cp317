import { Button } from '../../shared/components/Button'
import { Tags } from '../../shared/components/Tags'
import type { Community } from './types'

export function CommunityCard({ community: c, open, join, busy = false }: { community: Community; open?: () => void; join: () => void; busy?: boolean }) {
  return <article className="community-card">
    <div className="post-context"><span>{c.visibility === 'private' ? 'Private · Members only' : 'Public'}</span>{c.role && <span>{c.role}</span>}</div>
    <h2>{open ? <button className="post-title" onClick={open}>{c.name}</button> : c.name}</h2>
    <p>{c.description}</p><Tags tags={c.tags} />
    <div className="community-card-footer"><span>{c.member_count} members</span>
      {c.role !== 'owner' && <Button disabled={busy || (c.visibility === 'private' && !c.joined)} onClick={join}>{c.joined ? 'Leave community' : 'Join community'}</Button>}
      {open && <Button className="button quiet" onClick={open}>View community →</Button>}
    </div>
  </article>
}
