import { Button } from './Button'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Icon } from './Icon'

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const previous = document.activeElement as HTMLElement; ref.current?.showModal(); return () => previous?.focus() }, [])
  return <dialog ref={ref} className="community-modal" aria-label={title} onCancel={close}><div className="community-title"><h2>{title}</h2><Button className="button quiet" onClick={close} aria-label="Close form"><Icon name="close" /></Button></div>{children}</dialog>
}
