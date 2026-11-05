export type Category = 'General Discussion' | 'Study Question' | 'Resource Sharing'
export type Reply = { id: string; author: string; body: string; date: string; likes: number; liked: boolean }
export type Post = { id: string; author: string; title: string; body: string; category: Category; course: string; communityId: string; tags: string[]; date: string; likes: number; liked: boolean; replies: Reply[] }
export type PostInput = Omit<Post, 'id' | 'author' | 'date' | 'likes' | 'liked' | 'replies'>
