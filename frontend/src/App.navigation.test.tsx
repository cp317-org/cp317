import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import App from './App'

beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true } })
beforeEach(() => { window.localStorage.clear() })

describe('feature navigation', () => {
  it('keeps note drafts and discussion data while membership changes update the joined feed', async () => {
    render(<App />)
    await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Scrum fundamentals'))
    fireEvent.change(screen.getByLabelText('Markdown note'), { target: { value: '# Unsaved study plan' } })

    fireEvent.click(screen.getByRole('button', { name: 'Discussions' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Discussions' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create Post' }))
    const form = within(screen.getByRole('dialog'))
    fireEvent.change(form.getByLabelText('Post title'), { target: { value: 'Networks revision session' } })
    fireEvent.change(form.getByLabelText('Post content'), { target: { value: 'Let’s compare our revision notes.' } })
    fireEvent.change(form.getByLabelText('Community (optional)'), { target: { value: 'cp372' } })
    fireEvent.click(form.getByRole('button', { name: 'Create Post' }))
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: 'I can bring a TCP example.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit response' }))

    fireEvent.click(screen.getByRole('button', { name: 'Communities' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Communities' })).toBeInTheDocument()
    const networks = within(screen.getByRole('heading', { name: 'CP372 · Computer Networks' }).closest('article')!)
    fireEvent.click(networks.getByRole('button', { name: 'Join community' }))
    expect(networks.getByText('33 members')).toBeInTheDocument()
    fireEvent.click(networks.getByRole('button', { name: 'View community →' }))
    expect(screen.getByRole('button', { name: 'Networks revision session' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Networks revision session' }))
    expect(screen.getByText('I can bring a TCP example.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Study workspace' }))
    expect(screen.getByLabelText('Markdown note')).toHaveValue('# Unsaved study plan')
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.getByRole('heading', { name: 'Unsaved study plan' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Discussions' }))
    fireEvent.click(screen.getByRole('button', { name: 'My Communities' }))
    expect(screen.getByRole('button', { name: 'Networks revision session' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'A useful way to visualize TCP flow control' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Networks revision session' }))
    expect(screen.getByText('I can bring a TCP example.')).toBeInTheDocument()
  })
})
