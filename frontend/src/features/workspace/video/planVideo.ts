import { buildScriptStoryboard } from './storyboard'
import type { StudyStoryboard } from './storyboard'

export const videoScriptPrompt = [
  'Write a short study video script using only the facts in my saved note. Use the language of the note.',
  'Choose one to five scenes in a helpful teaching order. Preserve numbers, units, and qualifications.',
  'For each scene, give a short heading (up to 50 characters) and one or two sentences (up to 120 characters) of readable on-screen text.',
  'Return only a JSON object shaped like {"scenes":[{"heading":"...","text":"..."}]}.',
  'Use plain text. Omit links, images, HTML, and production directions.',
].join(' ')

function plainField(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength && /[\p{L}\p{N}\p{S}]/u.test(value) &&
    !/<\/?[a-z][^>]*>|<!--|!\[|https?:\/\/|data:image\//i.test(value)
}

function isScene(value: unknown): value is { heading: string; text: string } {
  return typeof value === 'object' && value !== null && Object.keys(value).length === 2 &&
    'heading' in value && plainField(value.heading, 80) && 'text' in value && plainField(value.text, 260)
}

export function parseVideoScript(title: string, answer: string): StudyStoryboard {
  const invalid = new Error('ChatGPT returned an invalid study video script. Try writing the script again.')
  if (answer.length > 8_192) throw invalid
  const text = answer.trim()
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(text)
  let result: unknown
  try { result = JSON.parse(fenced?.[1] ?? text) } catch { throw invalid }
  if (typeof result !== 'object' || result === null || Object.keys(result).length !== 1 ||
    !('scenes' in result) || !Array.isArray(result.scenes) || result.scenes.length < 1 ||
    result.scenes.length > 5 || !result.scenes.every(isScene)) throw invalid
  return buildScriptStoryboard(title, result.scenes)
}
