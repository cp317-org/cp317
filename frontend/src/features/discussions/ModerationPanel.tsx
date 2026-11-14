import { useEffect, useState } from 'react'
import { listReports, moderateReport } from '../../shared/api/forum-client'
import type { Report } from '../../shared/api/forum-client'
import { Button } from '../../shared/components/Button'

export function ModerationPanel({ changed }: { changed: () => void }) {
  const [reports, setReports] = useState<Report[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let current = true
    setLoading(true); setError('')
    void listReports().then(items => { if (current) setReports(items) })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load reports.') })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [revision])
  async function review(id: string, action: 'remove' | 'dismiss') {
    if (busy || loading) return
    setBusy(id); setError('')
    try {
      await moderateReport(id, action)
      setReports(items => items.filter(item => item.id !== id))
      changed()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not review report.') }
    finally { setBusy('') }
  }
  return <section className="post-comments"><h2>Review reports</h2>
    <p className="text-muted">Reports appear here only when you have permission to moderate their content.</p>
    <Button disabled={loading || !!busy} onClick={() => setRevision(value => value + 1)}>Refresh reports</Button>
    {loading && <p role="status">Loading reports…</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {!loading && !error && !reports.length && <p>No reports awaiting your review.</p>}
    {reports.map(report => <article key={report.id} className="post-response">
      <h3>{report.target_title || `Reported ${report.target_kind || 'content'}`}</h3>
      <p>{report.group_name || 'General discussions'} · By {report.target_author_username || 'a student'}</p>
      <blockquote>{report.target_content}</blockquote>
      {report.resource && !report.target_is_removed && <p><a target="_blank" rel="noopener noreferrer" href={`/api/resources/${encodeURIComponent(report.resource)}/download/`}>Download reported file</a></p>}
      <p><strong>Reason:</strong> {report.reason}</p><p className="text-muted">Reported by {report.reporter_username}</p>
      <div className="community-actions">
        <Button disabled={loading || !!busy} onClick={() => void review(report.id, 'remove')}>Remove content</Button>
        <Button disabled={loading || !!busy} onClick={() => void review(report.id, 'dismiss')}>Dismiss report</Button>
      </div>
    </article>)}
  </section>
}
