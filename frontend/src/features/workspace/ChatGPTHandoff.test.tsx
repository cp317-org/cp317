import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ChatGPTHandoff } from './ChatGPTHandoff'

const note = { id: 'private-note', title: 'Retrieval practice', content: '# Why recall?\n\nA *spaced* review helps.', updated_at: 'today' }
const payload = (question: string) => `Question\n${question}\n\nNote\n${note.title}\n\n${note.content}`
const copyButton = () => screen.getByRole('button', { name: 'Copy note and question' })
const question = () => screen.getByLabelText('Question for ChatGPT')

it('copies only the saved note and question on request and opens first-party ChatGPT separately', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<ChatGPTHandoff note={note} ready />)
  expect(copyButton()).toBeDisabled()
  expect(screen.queryByRole('link')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' }))
  expect(question()).toHaveValue('Summarize this note')
  expect(writeText).not.toHaveBeenCalled()
  fireEvent.click(copyButton())
  const link = await screen.findByRole('link', { name: 'Open ChatGPT' })
  expect(writeText).toHaveBeenCalledExactlyOnceWith(payload('Summarize this note'))
  expect(link).toHaveAttribute('href', 'https://chatgpt.com/')
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(link).toHaveAttribute('referrerpolicy', 'no-referrer')
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.change(question(), { target: { value: 'How does spacing work?' } })
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByRole('status')).toBeEmptyDOMElement()
})

it.each(['denied', 'unavailable'])('offers the same selectable plain text when the clipboard is %s', async kind => {
  vi.stubGlobal('navigator', kind === 'denied' ? { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) } } : {})
  const { rerender } = render(<ChatGPTHandoff note={note} ready />)
  fireEvent.change(question(), { target: { value: '  What should I do?  ' } })
  fireEvent.click(copyButton())
  const manual = await screen.findByRole('textbox', { name: 'Text to copy' }) as HTMLTextAreaElement
  expect(manual).toHaveProperty('readOnly', true)
  expect(manual.value).toBe(payload('What should I do?'))
  manual.setSelectionRange(0, 0)
  fireEvent.click(screen.getByRole('button', { name: 'Select text' }))
  expect(manual).toHaveFocus()
  expect(manual.selectionEnd - manual.selectionStart).toBe(manual.value.length)
  expect(screen.getByRole('link', { name: 'Open ChatGPT' })).toHaveAttribute('href', 'https://chatgpt.com/')
  rerender(<ChatGPTHandoff note={{ ...note, content: 'Changed.' }} ready />)
  expect(screen.queryByLabelText('Text to copy')).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
})

it('suppresses stale clipboard completions, including after a note switch', async () => {
  let finish!: () => void
  vi.stubGlobal('navigator', { clipboard: { writeText: () => new Promise<void>(resolve => { finish = resolve }) } })
  const { rerender } = render(<ChatGPTHandoff note={note} ready />)
  fireEvent.click(screen.getByRole('button', { name: 'Find knowledge gaps' }))
  fireEvent.click(copyButton())
  fireEvent.change(question(), { target: { value: 'Another question' } })
  await act(async () => finish())
  expect(screen.queryByRole('link')).toBeNull()
  fireEvent.click(copyButton())
  rerender(<ChatGPTHandoff note={{ ...note, id: 'other' }} ready />)
  await act(async () => finish())
  expect(question()).toHaveValue('')
  expect(screen.queryByRole('link')).toBeNull()
  rerender(<ChatGPTHandoff note={note} ready={false} />)
  expect(question()).toBeDisabled()
  expect(copyButton()).toBeDisabled()
})
