export type Category = 'General Discussion' | 'Study Question' | 'Resource Sharing'
export const categories: Category[] = ['General Discussion', 'Study Question', 'Resource Sharing']

export type Reply = { 
  id: string; 
  parentId?: string | null; 
  author: string; 
  body: string; 
  date: string; 
  reportable?: boolean;
  upvotes: number;
  downvotes: number;
}

export type Post = { 
  id: string; 
  author: string; 
  title: string; 
  body: string; 
  category: Category; 
  course: string; 
  communityId: string; 
  tags: string[]; 
  date: string; 
  replies: Reply[]; 
  reportable?: boolean;
  upvotes: number;
  downvotes: number;
}

export type PostInput = Omit<Post, 'id' | 'author' | 'date' | 'replies' | 'reportable' | 'communityId' | 'upvotes' | 'downvotes'>