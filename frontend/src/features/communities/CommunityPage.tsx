import type { ReactNode } from 'react'
import { CommunityCard } from './CommunityCard'
import { CommunityMembers } from './CommunityMembers'
import type { Community } from './types'

export function CommunityPage({ community, join, changed, busy, children }: { community: Community; join: () => void; changed: () => void; busy: boolean; children: ReactNode }) {
  return <>
    <CommunityCard community={community} join={join} busy={busy} />
    {community.can_view_members && <CommunityMembers community={community} changed={changed} />}
    {children}
  </>
}
