import { Button } from '../../shared/components/Button'
import { useState } from 'react'
import { Modal } from '../../shared/components/Modal'
import { tagsFrom } from '../../shared/utils/tags'
import type { Community, CommunityInput } from './types'

export function CreateCommunityModal({ close, submit }: { close: () => void; submit: (community: CommunityInput) => void }) {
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
    <div className="community-actions"><Button type="button" className="button secondary" onClick={close}>Cancel</Button><Button className="button primary" disabled={Boolean(error)}>Create Community</Button></div>
  </form></Modal>
}
