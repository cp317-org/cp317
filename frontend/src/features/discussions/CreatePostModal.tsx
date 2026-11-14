import { Button } from '../../shared/components/Button'
import { useState } from 'react'
import { Modal } from '../../shared/components/Modal'
import { tagsFrom } from '../../shared/utils/tags'
import { categories } from './types'
import type { Category, PostInput } from './types'

export function CreatePostModal({ question, close, submit, audience }: { audience?: string; question: boolean; close: () => void; submit: (post: PostInput) => Promise<void> }) {
  const [category, setCategory] = useState<Category>(question ? 'Study Question' : 'General Discussion')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Modal title={question ? 'Ask a Question' : 'Create Post'} close={close} busy={busy}><form className="community-form" onSubmit={event => {
    event.preventDefault(); if (busy) return; const data = new FormData(event.currentTarget); const title = String(data.get('title')).trim(); const body = String(data.get('body')).trim(); const course = String(data.get('course') ?? '').trim();
    if (!title || !body || (category === 'Study Question' && !course)) return
    setBusy(true); setError('')
    void submit({ title, body, category, course, tags: tagsFrom(String(data.get('tags'))) })
      .catch(reason => setError(reason instanceof Error ? reason.message : 'The post could not be created.'))
      .finally(() => setBusy(false))
  }}>
    {audience && <p className="text-muted">Posting to {audience}</p>}
    <label>{category === 'Study Question' ? 'Question title' : 'Post title'}<input disabled={busy} name="title" required pattern=".*\S.*" maxLength={200} autoFocus /></label>
    <label>{category === 'Study Question' ? 'Detailed question description' : 'Post content'}<textarea disabled={busy} name="body" onChange={event => event.currentTarget.setCustomValidity(event.currentTarget.value.trim() ? '' : 'Enter post content.')} required maxLength={20000} rows={6} /></label>
    <label>Post category<select disabled={busy} value={category} onChange={event => setCategory(event.target.value as Category)}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
    {category === 'Study Question' && <label>Course or subject<input disabled={busy} name="course" required pattern=".*\S.*" maxLength={100} placeholder="e.g. CP317" /></label>}
    <label>Tags (comma separated)<input disabled={busy} name="tags" maxLength={300} placeholder="requirements, exam-prep" /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="community-actions"><Button type="button" className="button secondary" disabled={busy} onClick={close}>Cancel</Button><Button className="button primary" disabled={busy}>{busy ? 'Publishing…' : question ? 'Post Question' : 'Create Post'}</Button></div>
  </form></Modal>
}
