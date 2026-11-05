import type { ReactNode } from 'react'
import { CommunityCard } from './CommunityCard'
import type { Community } from './types'

/** The application composes the discussion feed here; Communities does not own it. */
export function CommunityPage({ community, join, children }: { community: Community; join: () => void; children: ReactNode }) {
  const restricted = community.visibility === 'Private' && !community.joined
  return <>
    <CommunityCard community={community} join={join} />
    {restricted
      ? <p className="empty-state">This is a private community. Only members can view its discussions. Membership requests are not available in this preview.</p>
      : children}
  </>
}
