import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const theme = readFileSync('src/shared/styles/theme.css', 'utf8')

function luminance(token: string) {
  const hex = theme.match(new RegExp(`--${token}: #([0-9a-f]{6});`, 'i'))?.[1]
  if (!hex) throw new Error(`Missing color token: ${token}`)
  const rgb = hex.match(/../g)!.map(channel => Number.parseInt(channel, 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
}

it('keeps input boundaries distinguishable on each neutral surface', () => {
  for (const surface of ['paper', 'ground', 'sidebar', 'raised']) {
    const values = [luminance('control'), luminance(surface)]
    const contrast = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
    expect(contrast, `Control border against ${surface}`).toBeGreaterThanOrEqual(3)
  }
})
