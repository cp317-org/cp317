import { Fragment, useEffect, useRef, useState } from 'react'
import type { Quiz, QuizAttempt, StudyClient } from '../../shared/api/study-client'
import { Button } from '../../shared/components/Button'
import { QuizQuestions } from './QuizView'
import './quiz-history.css'

type Props = { quiz: Quiz; client: StudyClient }
const attemptDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const percent = (attempt: QuizAttempt) => Math.round(100 * attempt.correct_count / attempt.total_count)

function AttemptReview({ quiz, attempt, number }: { quiz: Quiz; attempt: QuizAttempt; number: number }) {
  const missed = attempt.missed_question_ids.length
  const [missedOnly, setMissedOnly] = useState(missed > 0)
  const questions = quiz.questions.filter(question => Object.hasOwn(attempt.answers, question.id))
  return <section className="attempt-detail" aria-label={`Answers for attempt ${number}`}>
    <div className="attempt-review-heading">
      <h3>{missedOnly ? `${missed} missed ${missed === 1 ? 'question' : 'questions'}` : missed ? 'All answers' : 'All answers correct'}</h3>
      {missed > 0 && missed < questions.length && <Button onClick={() => setMissedOnly(!missedOnly)}>
        {missedOnly ? `Show all ${questions.length} answers` : 'Show missed only'}
      </Button>}
    </div>
    {questions.map((question, index) => {
      const incorrect = attempt.missed_question_ids.includes(question.id)
      if (missedOnly && !incorrect) return null
      return <section className="attempt-answer" key={question.id}>
        <h4>Question {index + 1} · {question.prompt}</h4>
        <dl>
          <div><dt>{incorrect ? 'Your answer' : 'Your correct answer'}</dt><dd>{question.options[attempt.answers[question.id]]}</dd></div>
          {incorrect && <div><dt>Correct answer</dt><dd>{question.options[question.answer_index]}</dd></div>}
        </dl>
        {question.explanation && <p className="answer-explanation">{question.explanation}</p>}
      </section>
    })}
  </section>
}

function QuizHistory({ quiz, client, onRetry }: Props & { onRetry: (attempt: QuizAttempt) => void }) {
  const [attempts, setAttempts] = useState<QuizAttempt[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    client.listQuizAttempts(quiz.id)
      .then(rows => { if (active) setAttempts(rows) })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load attempt history.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [client, quiz.id, revision])

  if (loading) return <p role="status">Loading attempt history…</p>
  if (error) return <div className="error" role="alert"><p>{error}</p><Button onClick={() => setRevision(previous => previous + 1)}>Retry history</Button></div>
  if (!attempts.length) return <p>Complete this saved quiz to see your first score here.</p>

  const [latest, previous] = attempts.filter(attempt => !attempt.source_attempt_id)
  const change = latest && previous ? percent(latest) - percent(previous) : null
  return <section aria-label="Attempt history">
    {change !== null && <p className="quiz-comparison">Latest two full quizzes · {percent(previous)}% → {percent(latest)}% ({change > 0 ? '+' : ''}{change} percentage {Math.abs(change) === 1 ? 'point' : 'points'}).</p>}
    <table className="attempt-history">
      <caption className="sr-only">Quiz attempts, newest first</caption>
      <thead><tr><th scope="col">Attempt</th><th scope="col">Score</th><th scope="col"><span className="sr-only">Review answers</span></th></tr></thead>
      <tbody>{attempts.map((attempt, index) => {
        const number = attempts.length - index
        const open = expanded === attempt.id
        const missed = attempt.missed_question_ids.length
        return <Fragment key={attempt.id}>
          <tr>
            <th scope="row">#{number} · {attempt.source_attempt_id ? 'Missed questions' : 'Full quiz'}<time dateTime={attempt.created_at}>{attemptDate.format(new Date(attempt.created_at))}</time></th>
            <td>{attempt.correct_count} / {attempt.total_count}<small>{percent(attempt)}%</small></td>
            <td><div className="attempt-row-actions">
              <Button aria-label={`${open ? 'Hide' : 'Review'} attempt ${number}`} aria-expanded={open} onClick={() => setExpanded(open ? null : attempt.id)}>{open ? 'Hide' : 'Review'}</Button>
              {missed > 0 && <Button aria-label={`Retry ${missed} missed ${missed === 1 ? 'question' : 'questions'} from attempt ${number}`} onClick={() => onRetry(attempt)}>Retry {missed} missed</Button>}
            </div></td>
          </tr>
          {open && <tr><td colSpan={3}>
            <AttemptReview quiz={quiz} attempt={attempt} number={number} />
          </td></tr>}
        </Fragment>
      })}</tbody>
    </table>
  </section>
}

export function SavedQuizPractice({ quiz, client }: Props) {
  const [view, setView] = useState<'practice' | 'history'>(() =>
    window.history.state?.quizHistoryId === quiz.id ? 'history' : 'practice')
  const [source, setSource] = useState<QuizAttempt | null>(null)
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [result, setResult] = useState<QuizAttempt | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const practiceButton = useRef<HTMLButtonElement>(null)
  const historyButton = useRef<HTMLButtonElement>(null)
  const requestId = useRef<string | null>(null)
  const questions = source ? quiz.questions.filter(question => source.missed_question_ids.includes(question.id)) : quiz.questions
  const complete = questions.every(question => Object.hasOwn(answers, question.id))

  function show(next: 'practice' | 'history') {
    window.history.replaceState({ ...window.history.state, quizHistoryId: next === 'history' ? quiz.id : null }, '')
    setView(next)
  }

  function start(next: QuizAttempt | null) {
    setSource(next)
    setAnswers({})
    setResult(null)
    setError('')
    requestId.current = null
    show('practice')
    practiceButton.current?.focus()
  }

  async function submit() {
    if (!complete || saving || result) return
    setSaving(true)
    setError('')
    try {
      requestId.current ??= crypto.randomUUID()
      const saved = await client.saveQuizAttempt(quiz.id, {
        request_id: requestId.current, answers, source_attempt_id: source?.id ?? null,
      })
      setResult(saved)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this attempt. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return <>
    <div className="editor-tabs quiz-view-switch" aria-label="Saved quiz views">
      <button type="button" ref={practiceButton} aria-pressed={view === 'practice'} onClick={() => show('practice')}>Practice</button>
      <button type="button" ref={historyButton} disabled={saving} aria-pressed={view === 'history'} onClick={() => show('history')}>Attempt history</button>
    </div>
    {view === 'history' ? <QuizHistory client={client} quiz={quiz} onRetry={start} /> : <div className="quiz-view">
      {source && <p className="quiz-retry-heading"><strong>Retry missed questions</strong> · {questions.length} {questions.length === 1 ? 'question' : 'questions'}</p>}
      <QuizQuestions questions={questions} answers={result?.answers ?? answers} checked={Boolean(result)} disabled={saving} onAnswer={(id, choice) => {
        setAnswers(current => ({ ...current, [id]: choice }))
        requestId.current = null
        setError('')
      }} />
      {error && <p className="error" role="alert">{error}</p>}
      {result && <p className="quiz-score" role="status">{result.correct_count} of {result.total_count} correct · Attempt saved</p>}
      <div className="quiz-actions">
        {result ? <>
          {result.missed_question_ids.length > 0 && <Button className="button primary" onClick={() => start(result)}>Retry missed questions</Button>}
          <Button onClick={() => { show('history'); historyButton.current?.focus() }}>View attempt history</Button>
          <Button onClick={() => start(null)}>Take full quiz again</Button>
        </> : <>
          <Button className="button primary" disabled={!complete || saving} onClick={() => void submit()}>{saving ? 'Saving attempt…' : 'Check answers'}</Button>
          {source && <Button disabled={saving} onClick={() => start(null)}>Back to full quiz</Button>}
          {!complete && <small className="text-muted">Answer every question to check your score.</small>}
        </>}
      </div>
    </div>}
  </>
}
