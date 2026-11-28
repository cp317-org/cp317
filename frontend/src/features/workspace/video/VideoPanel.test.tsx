import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChatGPTPlan } from '../useChatGPTPlan'
import type { StudyStoryboard } from './storyboard'
import { exportStudyVideo } from './exportStudyVideo'
import VideoPanel from './VideoPanel'

vi.mock('@remotion/player', () => ({
  Player: ({ inputProps }: { inputProps: { story: StudyStoryboard } }) =>
    <div aria-label="Video preview">{inputProps.story.scenes.map(scene => scene.text).join(' ')}</div>,
}))
vi.mock('./exportStudyVideo', () => ({ exportStudyVideo: vi.fn() }))

const note = { id: 'n1', updated_at: '2026-11-27', title: 'Shuttle / Timing', content: 'Buses check for updates every four seconds.' }
const plan = { selected: false, expired: false, run: vi.fn<ChatGPTPlan['run']>() }

afterEach(() => vi.unstubAllGlobals())

it.each(['mp4', 'webm'] as const)('plays the finished %s inline and downloads the same file', async extension => {
  const blob = new Blob(['video'], { type: 'video/' + extension })
  const urls = { createObjectURL: vi.fn(() => 'blob:export'), revokeObjectURL: vi.fn() }
  vi.stubGlobal('URL', urls)
  vi.mocked(exportStudyVideo).mockResolvedValueOnce({ blob, extension })
  const { unmount } = render(<VideoPanel note={note} plan={plan} />)
  expect(screen.getByLabelText('Video preview')).toHaveTextContent('every four seconds')
  fireEvent.click(screen.getByRole('button', { name: 'Generate video' }))
  const link = await screen.findByRole('link', { name: 'Download ' + extension.toUpperCase() })
  expect(link).toHaveAttribute('download', 'Shuttle-Timing.' + extension)
  expect(link).toHaveAttribute('href', 'blob:export')
  const video = screen.getByLabelText('Generated video for ' + note.title) as HTMLVideoElement
  expect(video.tagName).toBe('VIDEO')
  expect(video.getAttribute('src')).toBe(link.getAttribute('href'))
  expect(video.autoplay && video.controls && video.playsInline && video.muted).toBe(true)
  expect(screen.queryByLabelText('Video preview')).toBeNull()
  fireEvent.error(video)
  expect(screen.getByRole('status')).toHaveTextContent('You can still download it')
  expect(link).toHaveAttribute('href', 'blob:export')
  expect(plan.run).not.toHaveBeenCalled()
  unmount()
  expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:export')
})

it('cancels an export and ignores its late completion', async () => {
  let finish!: (result: Awaited<ReturnType<typeof exportStudyVideo>>) => void
  vi.mocked(exportStudyVideo).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  render(<VideoPanel note={note} plan={plan} />)
  fireEvent.click(screen.getByRole('button', { name: 'Generate video' }))
  await waitFor(() => expect(exportStudyVideo).toHaveBeenCalled())
  const signal = vi.mocked(exportStudyVideo).mock.calls[0][1]
  fireEvent.click(screen.getByRole('button', { name: 'Cancel generation' }))
  expect(signal.aborted).toBe(true)
  await act(async () => finish({ blob: new Blob(['late']), extension: 'webm' }))
  expect(screen.queryByRole('link', { name: /download/i })).toBeNull()
  expect(screen.getByRole('button', { name: 'Generate video' })).toBeEnabled()
})

it('drafts scene text only on request and lets the student switch back to the original', async () => {
  const run = vi.fn<ChatGPTPlan['run']>().mockResolvedValue(JSON.stringify({
    scenes: [{ heading: 'Polling', text: 'Check for updates every four seconds.' }],
  }))
  render(<VideoPanel note={note} plan={{ selected: true, expired: false, run }} />)
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Draft script with ChatGPT' }))
  expect(await screen.findByRole('button', { name: 'Use original note' })).toBeEnabled()
  expect(run).toHaveBeenCalledWith('chat', note, expect.any(String), [], expect.any(AbortSignal))
  expect(screen.getByLabelText('Video preview')).toHaveTextContent('Check for updates every four seconds.')
  fireEvent.click(screen.getByRole('button', { name: 'Use original note' }))
  expect(screen.getByLabelText('Video preview')).toHaveTextContent(note.content)
})
