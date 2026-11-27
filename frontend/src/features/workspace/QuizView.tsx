import { Button } from '../../shared/components/Button'
import { useId, useState } from 'react'
import type { QuizDraft, QuizQuestion } from '../../shared/api/study-client'

type QuestionProps = {
  questions: QuizQuestion[]
  answers: Record<string, number>
  checked: boolean
  disabled?: boolean
  onAnswer?: (id: string, choice: number) => void
}

export function QuizQuestions({ questions, answers, checked, disabled, onAnswer }: QuestionProps) {
  const groupId = useId()
  return <>{questions.map((question, index) => <fieldset key={question.id} className="quiz-question" disabled={checked || disabled}>
    <legend><span className="question-number">{index + 1}.</span>{question.prompt}</legend>
    {question.options.map((option, optionIndex) => <label key={optionIndex} className={`answer-option${checked && optionIndex === question.answer_index ? ' correct' : checked && answers[question.id] === optionIndex ? ' incorrect' : ''}`}>
      <input type="radio" name={`${groupId}-${question.id}`} value={optionIndex} checked={answers[question.id] === optionIndex} onChange={() => onAnswer?.(question.id, optionIndex)} /><span>{option}</span>
      {checked && optionIndex === question.answer_index && <small>Correct answer</small>}
    </label>)}
    {checked && <p className="answer-explanation">{question.explanation}</p>}
  </fieldset>)}</>
}

export function QuizView({ quiz }: { quiz: QuizDraft }) {
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [checked, setChecked] = useState(false)
  const complete = quiz.questions.every(question => Object.hasOwn(answers, question.id))
  const correct = quiz.questions.filter(question => answers[question.id] === question.answer_index).length
  return <div className="quiz-view">
    <QuizQuestions questions={quiz.questions} answers={answers} checked={checked}
      onAnswer={(id, choice) => setAnswers(current => ({ ...current, [id]: choice }))} />
    {checked && <p className="quiz-score" role="status">{correct} of {quiz.questions.length} correct</p>}
    <div className="quiz-actions"><Button className="button primary" disabled={!complete && !checked} onClick={() => { if (checked) { setAnswers({}); setChecked(false) } else setChecked(true) }}>{checked ? 'Try again' : 'Check answers'}</Button>
      {!complete && !checked && <small className="text-muted">Answer every question to check your score.</small>}
    </div>
  </div>
}
