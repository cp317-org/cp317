import { isQuizDraft } from '../../shared/api/study-client'
import type { QuizDraft } from '../../shared/api/study-client'

export function planQuiz(noteId: string, text: string): QuizDraft {
  const invalid = new Error('ChatGPT returned an incomplete quiz. Generate another quiz to try again.')
  let data: unknown
  try { data = JSON.parse(text) } catch { throw invalid }
  if (!data || typeof data !== 'object' || !('title' in data) || !('questions' in data) || !Array.isArray(data.questions)) throw invalid
  const questions = data.questions.map((question: unknown, index: number) => {
    if (!question || typeof question !== 'object') throw invalid
    const { prompt, options, answer_index, explanation } = question as Record<string, unknown>
    return { id: `q${index + 1}`, prompt, options, answer_index, explanation }
  })
  const draft = { note_id: noteId, title: data.title, questions }
  if (!isQuizDraft(draft) || draft.title.length > 255 || draft.questions.length > 10 ||
      draft.questions.some(q => q.prompt.length > 2000 || q.options.length > 6 || q.options.some(o => o.length > 500) ||
        !q.explanation.trim() || q.explanation.length > 2000)) throw invalid
  return draft
}
