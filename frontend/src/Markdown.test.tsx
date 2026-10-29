import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

describe('safe Markdown preview', () => {
  it('renders headings, emphasis and code without introducing another page h1', () => {
    const { container } = render(<Markdown>{'# Study notes\n\n**Important** and *useful*.\n\n```js\nconst note = 1\n```'}</Markdown>)
    expect(screen.getByRole('heading', { name: 'Study notes', level: 2 })).toBeInTheDocument()
    expect(container.querySelector('h1')).toBeNull()
    expect(container.querySelector('strong')).toHaveTextContent('Important')
    expect(container.querySelector('em')).toHaveTextContent('useful')
    expect(container.querySelector('pre code')).toHaveTextContent('const note = 1')
  })

  it('drops raw HTML and remote images and blocks executable links', () => {
    const { container } = render(<Markdown>{[
      '<script>alert("unsafe")</script>',
      '<img src="https://example.com/tracker.png" onerror="alert(1)">',
      '[unsafe link](javascript:alert%281%29)',
      '![external image](https://example.com/tracker.png)',
      '[safe link](https://example.com/notes)',
    ].join('\n\n')}</Markdown>)
    expect(container.querySelector('script, img, iframe, [onclick], [onerror]')).toBeNull()
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(screen.getByRole('link', { name: 'safe link' })).toHaveAttribute('href', 'https://example.com/notes')
  })
})
