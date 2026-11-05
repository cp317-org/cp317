import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { categories } from './data'
import { Icon } from '../Icon'
import type { Category, Community, Post } from './data'
export const tagsFrom = (value: string) => [...new Set(value.split(',').map(tag => tag.trim().replace(/^#/, '')).filter(Boolean))].slice(0, 10)
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const previous = document.activeElement as HTMLElement; ref.current?.showModal(); return () => previous?.focus() }, [])
  return <dialog ref={ref} className="community-modal" aria-label={title} onCancel={close}><div className="community-title"><h2>{title}</h2><button className="button quiet" onClick={close} aria-label="Close form"><Icon name="close" /></button></div>{children}</dialog>
}
export function CreatePostModal({ question, communityId, communities, close, submit }: { question: boolean; communityId: string; communities: Community[]; close: () => void; submit: (post: Omit<Post, 'id' | 'author' | 'date' | 'likes' | 'liked' | 'replies'>) => void }) {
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
    <div className="community-actions"><button type="button" className="button secondary" onClick={close}>Cancel</button><button className="button primary">{question ? 'Post Question' : 'Create Post'}</button></div>
  </form></Modal>
}
export function CreateCommunityModal({ close, submit }: { close: () => void; submit: (community: Omit<Community, 'id' | 'members' | 'joined'>) => void }) {
  const [image, setImage] = useState(''); const [error, setError] = useState('')
  return <Modal title="Create Community" close={close}><form className="community-form" onSubmit={event => {
    event.preventDefault(); const data = new FormData(event.currentTarget); const name = String(data.get('name')).trim(); const description = String(data.get('description')).trim(); if (!name || !description || error) return
    submit({ name, description, category: String(data.get('category')), tags: tagsFrom(String(data.get('tags'))), visibility: String(data.get('visibility')) as Community['visibility'], image })
  }}>
    <label>Community Name<input name="name" required pattern=".*\S.*" maxLength={100} autoFocus /></label>
    <label>Description<textarea name="description" onChange={event => event.currentTarget.setCustomValidity(event.currentTarget.value.trim() ? '' : 'Enter a description.')} required maxLength={2000} rows={4} /></label>
    <label>Category<select name="category">{['Course', 'Academic subject', 'Study group', 'General interest'].map(value => <option key={value}>{value}</option>)}</select></label>
    <label>Tags (comma separated)<input name="tags" maxLength={300} /></label>
    <label>Visibility<select name="visibility"><option>Public</option><option>Private</option></select></label>
    <label>Community Image (optional, up to 2 MB)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { const file = event.target.files?.[0]; setImage(''); setError(''); if (!file) return; if (file.size > 2 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setError('Choose a PNG, JPEG, or WebP image under 2 MB.'); return }; const reader = new FileReader(); reader.onload = () => setImage(String(reader.result)); reader.readAsDataURL(file) }} /></label>
    {image && <img className="community-image" src={image} alt="Community preview" />}{error && <p role="alert">{error}</p>}
    <div className="community-actions"><button type="button" className="button secondary" onClick={close}>Cancel</button><button className="button primary" disabled={Boolean(error)}>Create Community</button></div>
  </form></Modal>
}
