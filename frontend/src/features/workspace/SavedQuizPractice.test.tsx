import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createStudyClient } from '../../shared/api/study-client'
import type { Quiz, QuizAttempt } from '../../shared/api/study-client'
import { SavedQuizPractice } from './SavedQuizPractice'

afterEach(() => window.history.replaceState(null, ''))

const quiz: Quiz = {
  id: 'quiz', note_id: 'note', title: 'Water cycle', created_at: '2026-01-01T12:00:00Z',
  questions: [
    { id: 'gas', prompt: 'What turns liquid into gas?', options: ['Evaporation', 'Precipitation'], answer_index: 0, explanation: 'Evaporation turns liquid into gas.' },
    { id: 'cloud', prompt: 'What forms clouds?', options: ['Condensation', 'Melting'], answer_index: 0, explanation: 'Water vapor condenses into droplets.' },
  ],
}
const original: QuizAttempt = {
  id: 'first', created_at: '2026-01-01T12:30:00Z', source_attempt_id: null,
  answers: { gas: 0, cloud: 1 }, correct_count: 1, total_count: 2, missed_question_ids: ['cloud'],
}
const retry: QuizAttempt = {
  id: 'second', created_at: '2026-01-01T13:00:00Z', source_attempt_id: original.id,
  answers: { cloud: 0 }, correct_count: 1, total_count: 1, missed_question_ids: [],
}

it('replays an unconfirmed submission with the same ID and grades a missed-question retry separately', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error('Connection interrupted.'))
    .mockResolvedValueOnce(original).mockResolvedValueOnce(retry)
  const client = { ...createStudyClient('api'), saveQuizAttempt: save }
  render(<SavedQuizPractice quiz={quiz} client={client} />)
  const check = screen.getByRole('button', { name: 'Check answers' })
  expect(check).toBeDisabled()
  fireEvent.click(screen.getByRole('radio', { name: 'Evaporation' }))
  fireEvent.click(screen.getByRole('radio', { name: 'Melting' }))
  fireEvent.click(check)
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection interrupted.')
  expect(screen.getByRole('radio', { name: 'Melting' })).toBeChecked()
  fireEvent.click(check)
  expect(await screen.findByRole('status')).toHaveTextContent('1 of 2 correct')
  expect(save.mock.calls[0]).toEqual([quiz.id, { request_id: expect.stringMatching(/^[\da-f-]{36}$/), answers: original.answers, source_attempt_id: null }])
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0])

  fireEvent.click(screen.getByRole('button', { name: 'Retry missed questions' }))
  expect(screen.getAllByRole('group')).toHaveLength(1)
  expect(screen.queryByRole('radio', { name: 'Evaporation' })).toBeNull()
  expect(screen.getByRole('radio', { name: 'Melting' })).not.toBeChecked()
  fireEvent.click(screen.getByRole('radio', { name: 'Condensation' }))
  fireEvent.click(screen.getByRole('button', { name: 'Check answers' }))
  expect(await screen.findByRole('status')).toHaveTextContent('1 of 1 correct')
  expect(save.mock.calls[2]).toEqual([quiz.id, { request_id: expect.any(String), answers: { cloud: 0 }, source_attempt_id: original.id }])
  expect(save.mock.calls[2][1].request_id).not.toEqual(save.mock.calls[0][1].request_id)
  expect(screen.queryByRole('button', { name: 'Retry missed questions' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Take full quiz again' }))
  expect(screen.getAllByRole('group')).toHaveLength(2)
  expect(screen.getByRole('button', { name: 'Check answers' })).toBeDisabled()
})

it('compares full attempts, labels a partial retry, and reopens missed questions from history', async () => {
  const perfect: QuizAttempt = { ...original, id: 'third', created_at: '2026-01-02T12:00:00Z', correct_count: 2, missed_question_ids: [], answers: { gas: 0, cloud: 0 } }
  const client = { ...createStudyClient('api'), listQuizAttempts: vi.fn().mockResolvedValue([perfect, retry, original]) }
  render(<SavedQuizPractice quiz={quiz} client={client} />)
  fireEvent.click(screen.getByRole('button', { name: 'Attempt history' }))
  const table = await screen.findByRole('table', { name: 'Quiz attempts, newest first' })
  expect(client.listQuizAttempts).toHaveBeenCalledWith(quiz.id)
  expect(screen.getByText(/50% → 100% \(\+50 percentage points\)/)).toBeVisible()
  const rows = within(table).getAllByRole('row')
  expect(rows[1]).toHaveTextContent('#3 · Full quiz')
  expect(rows[2]).toHaveTextContent('#2 · Missed questions')
  expect(rows[2]).toHaveTextContent('1 / 1')
  expect(rows[3]).toHaveTextContent('#1 · Full quiz')

  fireEvent.click(screen.getByRole('button', { name: 'Review attempt 1' }))
  const review = screen.getByRole('region', { name: 'Answers for attempt 1' })
  expect(within(review).getByRole('heading', { name: '1 missed question' })).toBeVisible()
  expect(within(review).getByText('Your answer').nextElementSibling).toHaveTextContent('Melting')
  expect(within(review).getByText('Correct answer').nextElementSibling).toHaveTextContent('Condensation')
  expect(within(review).getByText('Water vapor condenses into droplets.')).toBeVisible()
  expect(within(review).queryByText(/What turns liquid into gas/)).toBeNull()
  fireEvent.click(within(review).getByRole('button', { name: 'Show all 2 answers' }))
  expect(within(review).getByText('Your correct answer').nextElementSibling).toHaveTextContent('Evaporation')
  fireEvent.click(within(review).getByRole('button', { name: 'Show missed only' }))
  expect(within(review).queryByText('Your correct answer')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Hide attempt 1' }))
  expect(screen.queryByRole('region', { name: 'Answers for attempt 1' })).toBeNull()
  expect(within(rows[1]).queryByRole('button', { name: /Retry/ })).toBeNull()
  fireEvent.click(within(rows[1]).getByRole('button', { name: 'Review attempt 3' }))
  const perfectReview = screen.getByRole('region', { name: 'Answers for attempt 3' })
  expect(within(perfectReview).getByRole('heading', { name: 'All answers correct' })).toBeVisible()
  expect(within(perfectReview).getAllByText('Your correct answer')).toHaveLength(2)
  expect(within(perfectReview).queryByRole('button')).toBeNull()
  fireEvent.click(within(rows[3]).getByRole('button', { name: 'Retry 1 missed question from attempt 1' }))
  expect(screen.getAllByRole('group')).toHaveLength(1)
  expect(screen.getByRole('radio', { name: 'Condensation' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Practice' })).toHaveFocus()
})

it('recovers failed history loads without dropping an unfinished practice answer', async () => {
  const client = { ...createStudyClient('api'), listQuizAttempts: vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce([]) }
  render(<SavedQuizPractice quiz={quiz} client={client} />)
  fireEvent.click(screen.getByRole('radio', { name: 'Melting' }))
  fireEvent.click(screen.getByRole('button', { name: 'Attempt history' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Offline')
  fireEvent.click(screen.getByRole('button', { name: 'Retry history' }))
  expect(await screen.findByText('Complete this saved quiz to see your first score here.')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Practice' }))
  expect(screen.getByRole('radio', { name: 'Melting' })).toBeChecked()
})

it('opens history from a result, restores the same quiz on remount, and preserves the workspace state', async () => {
  const client = { ...createStudyClient('api'), listQuizAttempts: vi.fn().mockResolvedValue([original]), saveQuizAttempt: vi.fn().mockResolvedValue(original) }
  window.history.replaceState({ workspaceView: 'quizzes', selectedQuizId: quiz.id }, '')
  const { unmount } = render(<SavedQuizPractice quiz={quiz} client={client} />)
  fireEvent.click(screen.getByRole('radio', { name: 'Evaporation' }))
  fireEvent.click(screen.getByRole('radio', { name: 'Melting' }))
  fireEvent.click(screen.getByRole('button', { name: 'Check answers' }))
  fireEvent.click(await screen.findByRole('button', { name: 'View attempt history' }))
  await screen.findByRole('table')
  expect(screen.getByRole('button', { name: 'Attempt history' })).toHaveFocus()
  expect(window.history.state).toMatchObject({ workspaceView: 'quizzes', selectedQuizId: quiz.id })
  unmount()

  const { unmount: closeOther } = render(<SavedQuizPractice quiz={{ ...quiz, id: 'different' }} client={client} />)
  expect(screen.getByRole('button', { name: 'Practice' })).toHaveAttribute('aria-pressed', 'true')
  closeOther()
  render(<SavedQuizPractice quiz={quiz} client={client} />)
  expect(await screen.findByRole('row', { name: /#1 · Full quiz/ })).toHaveTextContent('1 / 2')
  fireEvent.click(screen.getByRole('button', { name: 'Practice' }))
  expect(window.history.state.quizHistoryId).toBeNull()
})
