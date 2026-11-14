import { Button } from './Button'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Icon } from './Icon'

export function Modal({ title, close, children, busy = false }: { title: string; close: () => void; children: ReactNode; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const dialog = ref.current
    dialog?.showModal()
    return () => {
      // Release the modal's inert background before returning focus to its trigger.
      dialog?.close()
      previous?.focus()
    }
  }, [])
  return <dialog ref={ref} className="community-modal" aria-label={title} onCancel={event => { event.preventDefault(); if (!busy) close() }}><div className="community-title"><h2>{title}</h2><Button className="button quiet" disabled={busy} onClick={close} aria-label="Close form"><Icon name="close" /></Button></div>{children}</dialog>
}
