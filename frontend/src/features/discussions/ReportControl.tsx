import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '../../shared/components/Button'
import { Modal } from '../../shared/components/Modal'
import { isReportableId, submitReport } from '../../shared/api/forum-client'
import type { ReportTarget } from '../../shared/api/forum-client'

export function ReportControl({ target, author, currentUsername, reportable }: { target: ReportTarget; author?: string; currentUsername?: string; reportable?: boolean }) {
  const [open, setOpen] = useState(false)
  const unavailableId = useId()

  if (reportable === false) return null
  if (target.kind === 'post') {
    const current = currentUsername?.trim()
    const owner = author?.trim()
    if (current && owner && current.toLocaleLowerCase() === owner.toLocaleLowerCase()) return null
    if (!isReportableId(target.id)) return <UnavailableReportButton id={unavailableId} reason="This post is not connected to a reportable forum record." />
    if (!current || !owner) return <UnavailableReportButton id={unavailableId} reason="Sign in to report this post." />
  }
  if (!isReportableId(target.id)) return null

  return <>
    <Button className="button quiet report-trigger" onClick={() => setOpen(true)}>
      Report {target.kind === 'resource' ? 'file' : target.kind}
    </Button>
    {open && <ReportDialog target={target} close={() => setOpen(false)} />}
  </>
}

function UnavailableReportButton({ id, reason }: { id: string; reason: string }) {
  return <div className="report-unavailable">
    <Button className="button quiet report-trigger" disabled aria-describedby={id}>Report post</Button>
    <span id={id} className="text-muted">{reason}</span>
  </div>
}

function ReportDialog({ target, close }: { target: ReportTarget; close: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const label = target.kind === 'post' ? 'forum post' : target.kind === 'resource' ? 'shared file' : 'comment'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !reason.trim()) return
    setBusy(true)
    setError('')
    try {
      await submitReport(target, reason)
      setSubmitted(true)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The report could not be submitted. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return <Modal title={`Report ${label}`} close={close} busy={busy}>
    {submitted ? <div className="report-confirmation">
      <p role="status">Your report was submitted. Thank you for helping keep the community safe.</p>
      <Button className="button primary" onClick={close}>Done</Button>
    </div> : <form className="community-form report-form" onSubmit={event => void submit(event)}>
      <p className="text-muted">Tell us why this {label} should be reviewed.</p>
      <label htmlFor="report-reason">Reason<textarea maxLength={4000} disabled={busy} id="report-reason" required rows={5} value={reason} onChange={event => setReason(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="community-actions">
        <Button type="button" className="button quiet" disabled={busy} onClick={close}>Cancel</Button>
        <Button type="submit" className="button primary" disabled={busy || !reason.trim()}>{busy ? 'Submitting…' : 'Submit report'}</Button>
      </div>
    </form>}
  </Modal>
}
