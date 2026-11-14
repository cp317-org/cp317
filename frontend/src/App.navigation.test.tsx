import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import App from './App'

beforeEach(() => { window.localStorage.clear() })

describe('feature navigation', () => {
  it('moves focus to the active page after section navigation', async () => {
    render(<App />)
    await screen.findByLabelText('Note title')
    const discussions = screen.getByRole('button', { name: 'Discussions' })
    discussions.focus()
    fireEvent.click(discussions)
    expect(screen.getByRole('main')).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Study workspace' }))
    expect(screen.getByRole('main')).toHaveFocus()
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main')
  })

  it('keeps forum actions out of browser-demo mode and preserves workspace edits', async () => {
    render(<App />)
    await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Scrum fundamentals'))
    fireEvent.change(screen.getByLabelText('Markdown note'), { target: { value: '# Unsaved study plan' } })

    fireEvent.click(screen.getByRole('button', { name: 'Discussions' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to access shared discussions' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Report post/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create Post' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Communities' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to access shared discussions' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Study workspace' }))
    expect(screen.getByLabelText('Markdown note')).toHaveValue('# Unsaved study plan')
  })
})
