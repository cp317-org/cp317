import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { QuizView } from './QuizView'
import type { QuizDraft } from '../../shared/api/study-client'

const quiz: QuizDraft = {
  note_id: 'scrum', title: 'Scrum practice', questions: [
    { id: 'roles', prompt: 'Who orders the backlog?', options: ['Product Owner', 'Developers'], answer_index: 0, explanation: 'The Product Owner orders the backlog.' },
    { id: 'review', prompt: 'What does the Sprint Review inspect?', options: ['Team process', 'Product increment'], answer_index: 1, explanation: 'The Sprint Review inspects the product increment.' },
  ],
}

describe('practice quiz', () => {
  it('requires every answer, scores the attempt, then resets for another attempt', () => {
    render(<QuizView quiz={quiz} />)
    const check = screen.getByRole('button', { name: 'Check answers' })
    expect(check).toBeDisabled()
    fireEvent.click(screen.getByRole('radio', { name: 'Product Owner' }))
    expect(check).toBeDisabled()
    fireEvent.click(screen.getByRole('radio', { name: 'Team process' }))
    expect(check).toBeEnabled()
    fireEvent.click(check)

    expect(screen.getByRole('status')).toHaveTextContent('1 of 2 correct')
    expect(screen.getAllByText('Correct answer')).toHaveLength(2)
    expect(screen.getByText('The Sprint Review inspects the product increment.')).toBeInTheDocument()
    screen.getAllByRole('radio').forEach(radio => expect(radio).toBeDisabled())

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check answers' })).toBeDisabled()
    screen.getAllByRole('radio').forEach(radio => {
      expect(radio).not.toBeChecked()
      expect(radio).toBeEnabled()
    })
  })
})
