import { fromMarkdown } from 'mdast-util-from-markdown'

type MarkdownNode = ReturnType<typeof fromMarkdown>['children'][number]

export const videoWidth = 960
export const videoHeight = 540
export const videoFps = 24
export const coverFrames = 2 * videoFps
const maxScenes = 5
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export type StudyScene = { heading: string; text: string; frames: number }
export type StudyStoryboard = { title: string; scenes: StudyScene[]; isExcerpt: boolean }
type Passage = Pick<StudyScene, 'heading' | 'text'>

// A wide glyph needs about twice as much space as the average Latin character.
function glyphWidth(glyph: string) {
  return /[ＭＷMW@]|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(glyph) ? 2 : 1
}

function passages(text: string, limit: number) {
  const glyphs = Array.from(segmenter.segment(text), entry => entry.segment)
  const parts: string[] = []
  for (let start = 0; start < glyphs.length;) {
    let end = start
    let width = 0
    let wordBreak = start
    let sentenceBreak = start
    while (end < glyphs.length && width + glyphWidth(glyphs[end]) <= limit) {
      const glyph = glyphs[end++]
      width += glyphWidth(glyph)
      if (glyph === ' ') wordBreak = end
      if (width >= limit / 2 && (/[。！？]/u.test(glyph) || (/[.!?]/.test(glyph) && glyphs[end] === ' '))) sentenceBreak = end
    }
    if (end < glyphs.length) {
      if (sentenceBreak > start) end = sentenceBreak
      else if (wordBreak > start) end = wordBreak
    }
    const part = glyphs.slice(start, end).join('').trim()
    if (part) parts.push(part)
    start = end
    while (glyphs[start] === ' ') start++
  }
  return parts
}

function caption(text: string, limit: number) {
  const [first = '', second] = passages(text.trim().replace(/\s+/g, ' '), limit)
  return second ? first + '…' : first
}

function inlineText(node: MarkdownNode): string {
  switch (node.type) {
    case 'text':
    case 'inlineCode':
    case 'code': return node.value
    case 'image':
    case 'imageReference': return node.alt ?? ''
    case 'break': return ' '
    case 'html': return ''
    default: return 'children' in node ? node.children.map(inlineText).join('') : ''
  }
}

export function buildStoryboard(title: string, content: string): StudyStoryboard {
  const sections: Passage[] = []
  let heading = ''
  let headingHasText = false
  function visit(node: MarkdownNode) {
    switch (node.type) {
      case 'heading':
        if (heading && !headingHasText) sections.push({ heading: '', text: heading })
        heading = inlineText(node).replace(/\s+/g, ' ').trim()
        headingHasText = false
        break
      case 'paragraph':
      case 'code': {
        const text = inlineText(node)
        if (/[\p{L}\p{N}\p{S}]/u.test(text)) {
          sections.push({ heading, text })
          headingHasText = true
        }
        break
      }
      case 'blockquote':
      case 'list':
      case 'listItem':
        node.children.forEach(visit)
        break
    }
  }
  fromMarkdown(content).children.forEach(visit)
  if (heading && !headingHasText) sections.push({ heading: '', text: heading })
  return buildScriptStoryboard(title, sections)
}

export function buildScriptStoryboard(title: string, sections: Passage[]): StudyStoryboard {
  const candidates: StudyScene[] = []
  const displayTitle = caption(title, 74)
  let isExcerpt = displayTitle !== title.trim().replace(/\s+/g, ' ')
  for (const section of sections) {
    const clean = section.text.replace(/\s+/g, ' ').trim()
    if (!/[\p{L}\p{N}\p{S}]/u.test(clean)) continue
    const heading = caption(section.heading, 56)
    if (heading !== section.heading.trim().replace(/\s+/g, ' ')) isExcerpt = true
    for (const passage of passages(clean, 134)) {
      const length = Array.from(segmenter.segment(passage)).reduce((sum, item) => sum + glyphWidth(item.segment), 0)
      const seconds = Math.max(3.5, Math.min(8, 1 + length / 20))
      candidates.push({ heading, text: passage, frames: Math.round(seconds * videoFps) })
    }
  }

  // Keep both ends of a longer note represented, in the author's original order.
  const scenes = candidates.length <= maxScenes ? candidates : Array.from({ length: maxScenes },
    (_, index) => candidates[Math.round(index * (candidates.length - 1) / (maxScenes - 1))])
  return { title: displayTitle || 'Untitled note', scenes, isExcerpt: isExcerpt || scenes.length < candidates.length }
}

export function videoDuration(story: StudyStoryboard) {
  return coverFrames + story.scenes.reduce((sum, scene) => sum + scene.frames, 0)
}
