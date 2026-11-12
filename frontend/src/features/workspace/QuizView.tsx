import { Button } from '../../shared/components/Button'
import { useId, useState } from 'react'
import type { QuizDraft } from '../../shared/api/study-client'

export function QuizView({ quiz }: { quiz: QuizDraft }) {
  const groupId = useId()
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [checked, setChecked] = useState(false)
  const complete = quiz.questions.every(question => answers[question.id] !== undefined)
  const correct = quiz.questions.filter(question => answers[question.id] === question.answer_index).length
  return <div className="quiz-view">
    {quiz.questions.map((question, index) => <fieldset key={question.id} className="quiz-question" disabled={checked}>
      <legend><span className="question-number">{index + 1}.</span>{question.prompt}</legend>
      {question.options.map((option, optionIndex) => <label key={optionIndex} className={`answer-option${checked && optionIndex === question.answer_index ? ' correct' : checked && answers[question.id] === optionIndex ? ' incorrect' : ''}`}>
        <input type="radio" name={`${groupId}-${question.id}`} value={optionIndex} checked={answers[question.id] === optionIndex} onChange={() => setAnswers(current => ({ ...current, [question.id]: optionIndex }))} /><span>{option}</span>
        {checked && optionIndex === question.answer_index && <small>Correct answer</small>}
      </label>)}
      {checked && <p className="answer-explanation">{question.explanation}</p>}
    </fieldset>)}
    {checked && <p className="quiz-score" role="status">{correct} of {quiz.questions.length} correct</p>}
    <div className="quiz-actions"><Button className="button primary" disabled={!complete && !checked} onClick={() => { if (checked) { setAnswers({}); setChecked(false) } else setChecked(true) }}>{checked ? 'Try again' : 'Check answers'}</Button>
      {!complete && !checked && <small className="text-muted">Answer every question to check your score.</small>}
    </div>
  </div>
}
