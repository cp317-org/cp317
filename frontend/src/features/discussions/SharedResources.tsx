import { useEffect, useRef, useState } from 'react'
import { listResources, uploadResource } from '../../shared/api/resources-client'
import type { SharedResource } from '../../shared/api/resources-client'
import { Button } from '../../shared/components/Button'
import { ReportControl } from './ReportControl'

export function SharedResources({ forum, canUpload, username, refreshVersion = 0 }: { forum: string; canUpload: boolean; username?: string; refreshVersion?: number }) {
  const [resources, setResources] = useState<SharedResource[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let current = true
    setLoading(true); setError('')
    void listResources(forum).then(items => { if (current) setResources(items) })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load resources.') })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [forum, revision, refreshVersion])
  return <section className="post-comments"><h2>Shared files</h2>
    {loading && <p role="status">Loading files…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    <Button disabled={loading || busy} onClick={() => setRevision(value => value + 1)}>Refresh files</Button>
    {!loading && !error && !resources.length && <p className="text-muted">No shared files yet.</p>}
    <ul>{resources.map(resource => <li key={resource.id} className="post-response">
      <a target="_blank" rel="noopener noreferrer" href={resource.download_url}>{resource.name}</a> <span className="text-muted">{Math.ceil(resource.size / 1024)} KiB · {resource.owner_username}</span>
      <ReportControl target={{ kind: 'resource', id: resource.id }} author={resource.owner_username} currentUsername={username} reportable />
    </li>)}</ul>
    {canUpload && <form className="community-form" onSubmit={event => {
      event.preventDefault()
      if (!file || busy) return
      setBusy(true); setError('')
      void uploadResource(forum, file).then(saved => {
        setResources(items => [...items.filter(item => item.id !== saved.id), saved]); setFile(null)
        if (fileInput.current) fileInput.current.value = ''
      }).catch(reason => setError(reason instanceof Error ? reason.message : 'Upload failed. Your selected file is still available to retry.'))
        .finally(() => setBusy(false))
    }}>
      <label>Share a Markdown or PDF file (up to 10 MiB)<input ref={fileInput} type="file" accept=".md,.pdf" disabled={busy || loading} onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
      <Button disabled={!file || busy || loading}>{busy ? 'Uploading…' : 'Upload file'}</Button>
    </form>}
  </section>
}
