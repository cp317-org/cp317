import { describe, expect, it } from 'vitest'
import { buildScriptStoryboard, buildStoryboard, coverFrames, videoDuration, videoFps } from './storyboard'

describe('note video storyboard', () => {
  it('keeps headings with their source text, without displaying Markdown links or fetching images', () => {
    const story = buildStoryboard('Campus shuttle', [
      'Polling', '=======', 'A **four-second** interval makes [15 checks](https://example.org) per minute.',
      '', '## Acceptance', '- At least **29 of 30** events arrive within 5 seconds.',
      '- The per-device limit is `16`.', '', '![Boarding diagram](https://example.org/tracker.png)',
    ].join('\n'))
    expect(story.scenes.map(({ heading, text }) => [heading, text])).toEqual([
      ['Polling', 'A four-second interval makes 15 checks per minute.'],
      ['Acceptance', 'At least 29 of 30 events arrive within 5 seconds.'],
      ['Acceptance', 'The per-device limit is 16.'],
      ['Acceptance', 'Boarding diagram'],
    ])
    expect(story.isExcerpt).toBe(false)
    expect(videoDuration(story)).toBe(coverFrames + story.scenes.reduce((total, scene) => total + scene.frames, 0))
  })

  it('selects ordered excerpts from the beginning and end of long notes and bounds the movie length', () => {
    const lines = Array.from({ length: 15 }, (_, i) => `Entry ${i + 1}.`)
    const story = buildStoryboard('Lecture', lines.join('\n\n'))
    expect(story.scenes).toHaveLength(5)
    expect(story.scenes[0].text).toBe(lines[0])
    expect(story.scenes.at(-1)?.text).toBe(lines.at(-1))
    const indexes = story.scenes.map(scene => lines.indexOf(scene.text))
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b))
    expect(story.isExcerpt).toBe(true)
    expect(videoDuration(story)).toBeLessThanOrEqual(42 * videoFps)
  })

  it('splits long non-Latin text and keeps combined emoji intact', () => {
    const text = ('物理👩🏽‍🔬').repeat(46)
    const story = buildStoryboard('实验', text)
    expect(story.scenes.length).toBeGreaterThan(1)
    expect(story.scenes.map(scene => scene.text).join('')).toBe(text)
    for (const scene of story.scenes) expect(scene.text.replaceAll('👩🏽‍🔬', '')).toMatch(/^[物理]+$/u)
    expect(story.isExcerpt).toBe(false)
  })

  it('uses a standalone heading as source material and ignores empty formatting', () => {
    expect(buildStoryboard('Study', '## One idea').scenes[0].text).toBe('One idea')
    expect(buildStoryboard('Study', '\n---\n\n<!-- hidden -->\n').scenes).toEqual([])
  })

  it('renders script strings literally and marks a shortened cover title', () => {
    const title = 'Long title '.repeat(12)
    const story = buildScriptStoryboard(title, [{ heading: 'Syntax', text: 'Double asterisks mark **bold** in Markdown.' }])
    expect(story.title).toMatch(/…$/u)
    expect(story.scenes[0].text).toContain('**bold**')
    expect(story.isExcerpt).toBe(true)
  })
})
