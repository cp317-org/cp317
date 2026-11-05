import type { Community } from './types'

export const initialCommunities: Community[] = [
  { id: 'cp317', name: 'CP317 · Software Engineering', description: 'Talk through requirements, compare design approaches, and find your next study partner.', category: 'Course', tags: ['CP317', 'software-engineering'], visibility: 'Public', members: 48, joined: true },
  { id: 'cp372', name: 'CP372 · Computer Networks', description: 'From packet switching to transport protocols. Bring your questions and work through them together.', category: 'Course', tags: ['CP372', 'networks'], visibility: 'Public', members: 32, joined: false },
  { id: 'study', name: 'Quiet study crew', description: 'A small group coordinating weekly library sessions and keeping each other accountable.', category: 'Study group', tags: ['study-sessions'], visibility: 'Private', members: 8, joined: false },
]
