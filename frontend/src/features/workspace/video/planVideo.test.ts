import { describe, expect, it } from 'vitest'
import { parseVideoScript } from './planVideo'
import { buildStoryboard } from './storyboard'

const scene = { heading: 'Poll timing', text: 'At second 13, the next four-second poll is at second 16.' }
const answer = JSON.stringify({ scenes: [scene] })

describe('ChatGPT video script', () => {
  it('uses the preview layout and timing for prose returned in JSON or a JSON code fence', () => {
    const expected = buildStoryboard('Shuttle study', '## Poll timing\nAt second 13, the next four-second poll is at second 16.')
    expect(parseVideoScript('Shuttle study', answer)).toEqual(expected)
    expect(parseVideoScript('Shuttle study', ['```json', answer, '```'].join('\r\n'))).toEqual(expected)
  })

  it('preserves literal punctuation in a programming or math note', () => {
    const text = 'Use count_items(x) when n < 7.'
    const result = parseVideoScript('Counting', JSON.stringify({ scenes: [{ heading: 'Arrays [i]', text }] }))
    expect(result.scenes[0]).toMatchObject({ heading: 'Arrays [i]', text })
  })

  it('rejects malformed, oversized, or instruction-bearing payloads', () => {
    for (const payload of [
      JSON.stringify({ scenes: [] }), JSON.stringify({ scenes: Array(6).fill(scene) }),
      JSON.stringify({ scenes: [{ ...scene, heading: 'a'.repeat(81) }] }),
      JSON.stringify({ scenes: [{ ...scene, text: 'a'.repeat(261) }] }),
      JSON.stringify({ scenes: [{ ...scene, text: '   ' }] }),
      JSON.stringify({ scenes: [{ ...scene, image: 'unexpected' }] }),
      JSON.stringify({ scenes: [{ ...scene, text: '<img src="example.png">' }] }),
      JSON.stringify({ scenes: [{ ...scene, text: '![picture](//example.com/q)' }] }),
      JSON.stringify({ scenes: [scene], script: 'run this' }), 'Here is your script: ' + answer,
      JSON.stringify({ scenes: [scene] }) + ' '.repeat(8192),
    ]) {
      expect(() => parseVideoScript('Note title', payload)).toThrow(/invalid study video script/)
    }
  })
})
