import { useState } from 'react'
import { Button } from '../../shared/components/Button'
import { Modal } from '../../shared/components/Modal'
import { tagsFrom } from '../../shared/utils/tags'
import type { CommunityInput } from './types'

export function CreateCommunityModal({ close, submit }: { close: () => void; submit: (community: CommunityInput) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Modal title="Create Community" close={close} busy={busy}><form className="community-form" onSubmit={event => {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim(), description = String(data.get('description')).trim()
    if (!name) return
    setBusy(true); setError('')
    void submit({ name, description, tags: tagsFrom(String(data.get('tags'))), visibility: data.get('visibility') as CommunityInput['visibility'] })
      .catch(reason => setError(reason instanceof Error ? reason.message : 'Could not create community.'))
      .finally(() => setBusy(false))
  }}>
    <label>Community Name<input name="name" disabled={busy} required pattern=".*\S.*" maxLength={100} autoFocus /></label>
    <label>Description<textarea name="description" disabled={busy} maxLength={5000} rows={4} /></label>
    <label>Tags (comma separated)<input name="tags" disabled={busy} maxLength={510} /></label>
    <label>Visibility<select name="visibility" disabled={busy}><option value="public">Public</option><option value="private">Private</option></select></label>
    <p className="text-muted">Public communities can be read and joined by signed-in students. Private communities are visible only to members; owners add members by username.</p>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="community-actions"><Button type="button" disabled={busy} onClick={close}>Cancel</Button><Button className="button primary" disabled={busy}>{busy ? 'Creating…' : 'Create Community'}</Button></div>
  </form></Modal>
}
