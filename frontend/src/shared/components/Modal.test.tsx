import { StrictMode, useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Modal } from './Modal'

it('releases the modal and restores its trigger after repeated effect setup', () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
    this.querySelector('button')?.focus()
  }
  const closeDialog = vi.spyOn(HTMLDialogElement.prototype, 'close')
  function Form() {
    const [open, setOpen] = useState(false)
    return <><button onClick={() => setOpen(true)}>Open form</button>
      {open && <Modal title="Example form" close={() => setOpen(false)}><label>Title<input /></label></Modal>}
    </>
  }
  render(<StrictMode><Form /></StrictMode>)
  const trigger = screen.getByRole('button', { name: 'Open form' })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog') as HTMLDialogElement
  expect(dialog.open).toBe(true)
  expect(closeDialog).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Close form' }))
  expect(dialog.open).toBe(false)
  expect(trigger).toHaveFocus()
  closeDialog.mockRestore()
})
