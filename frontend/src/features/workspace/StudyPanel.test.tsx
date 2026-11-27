import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { StudyPanel } from './StudyPanel'
import { createStudyClient } from '../../shared/api/study-client'
import type { ChatMessage, Note, QuizDraft } from '../../shared/api/study-client'

const note: Note = { id: 'note', title: 'Study note', content: 'Some study material.', updated_at: '2026-11-13T12:00:00Z' }

it('exposes chat progress outside busy content and preserves an announced failure', async () => {
  let reject!: (error: Error) => void
  const client = { ...createStudyClient('demo'), chat: vi.fn(() => new Promise<ChatMessage>((_, fail) => { reject = fail })) }
  const { container } = render(<StudyPanel client={client} note={note} ready mode="api" hidden={false} onSaveQuiz={client.saveQuiz} onOpenSavedQuiz={vi.fn()} />)
  const liveRegion = container.querySelector('p[aria-live="polite"]')
  expect(liveRegion).toBeEmptyDOMElement()
  fireEvent.change(screen.getByLabelText('Ask about this note'), { target: { value: 'Explain this.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  const progress = screen.getByRole('status')
  expect(progress).toBe(liveRegion)
  expect(progress).toHaveTextContent('Preparing a response…')
  expect(progress.closest('[aria-busy="true"]')).toBeNull()
  expect(progress.querySelector('[aria-hidden="true"]')).toHaveTextContent('0s')
  await act(async () => reject(new Error('The provider timed out.')))
  expect(screen.getByRole('alert')).toHaveTextContent('The provider timed out.')
  expect(screen.getByLabelText('Ask about this note')).toHaveValue('Explain this.')
  expect(liveRegion).toBeEmptyDOMElement()
})

it('announces quiz generation while pending and exposes generation errors', async () => {
  let reject!: (error: Error) => void
  const client = { ...createStudyClient('demo'), generateQuiz: vi.fn(() => new Promise<QuizDraft>((_, fail) => { reject = fail })) }
  const { container } = render(<StudyPanel client={client} note={note} ready mode="api" hidden={false} onSaveQuiz={client.saveQuiz} onOpenSavedQuiz={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Practice quiz' }))
  const liveRegion = container.querySelector('p[aria-live="polite"]')
  expect(liveRegion).toBeEmptyDOMElement()
  fireEvent.click(screen.getByRole('button', { name: 'Generate quiz' }))
  expect(screen.getByRole('status')).toBe(liveRegion)
  expect(liveRegion).toHaveTextContent('Generating quiz…')
  await act(async () => reject(new Error('Quiz generation failed.')))
  expect(screen.getByRole('alert')).toHaveTextContent('Quiz generation failed.')
  expect(screen.getByRole('button', { name: 'Generate quiz' })).toBeEnabled()
  expect(liveRegion).toBeEmptyDOMElement()
})
