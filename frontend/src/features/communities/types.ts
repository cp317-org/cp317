export type Community = { id: string; name: string; description: string; category: string; tags: string[]; visibility: 'Public' | 'Private'; image?: string; members: number; joined: boolean }
export type CommunityInput = Omit<Community, 'id' | 'members' | 'joined'>
