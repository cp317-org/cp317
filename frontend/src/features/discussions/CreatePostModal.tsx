import { Button } from '../../shared/components/Button'
import { useState } from 'react'
import { Modal } from '../../shared/components/Modal'
import { tagsFrom } from '../../shared/utils/tags'
import { categories } from './data'
import type { Category, PostInput } from './types'
import type { Community } from '../communities'

export function CreatePostModal({ question, communityId, communities, close, submit }: { question: boolean; communityId: string; communities: Community[]; close: () => void; submit: (post: PostInput) => void }) {
  const [category, setCategory] = useState<Category>(question ? 'Study Question' : 'General Discussion')
  return <Modal title={question ? 'Ask a Question' : 'Create Post'} close={close}><form className="community-form" onSubmit={event => {
    event.preventDefault(); const data = new FormData(event.currentTarget); const title = String(data.get('title')).trim(); const body = String(data.get('body')).trim(); const course = String(data.get('course') ?? '').trim();
    if (!title || !body || (category === 'Study Question' && !course)) return
    submit({ title, body, category, course, communityId: String(data.get('community')), tags: tagsFrom(String(data.get('tags'))) })
  }}>
    <label>{category === 'Study Question' ? 'Question title' : 'Post title'}<input name="title" required pattern=".*\S.*" maxLength={200} autoFocus /></label>
    <label>{category === 'Study Question' ? 'Detailed question description' : 'Post content'}<textarea name="body" onChange={event => event.currentTarget.setCustomValidity(event.currentTarget.value.trim() ? '' : 'Enter post content.')} required maxLength={20000} rows={6} /></label>
    <label>Post category<select value={category} onChange={event => setCategory(event.target.value as Category)}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
    {category === 'Study Question' && <label>Course or subject<input name="course" required pattern=".*\S.*" maxLength={100} placeholder="e.g. CP317" /></label>}
    <label>Community (optional)<select name="community" defaultValue={communityId}><option value="">No community</option>{communities.filter(c => c.visibility === 'Public' || c.joined).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label>Tags (comma separated)<input name="tags" maxLength={300} placeholder="requirements, exam-prep" /></label>
    <div className="community-actions"><Button type="button" className="button secondary" onClick={close}>Cancel</Button><Button className="button primary">{question ? 'Post Question' : 'Create Post'}</Button></div>
  </form></Modal>
}
