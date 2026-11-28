import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildStoryboard, videoDuration, videoFps, videoHeight, videoWidth } from './storyboard'
import { exportStudyVideo } from './exportStudyVideo'

const renderer = vi.hoisted(() => ({
  canRenderMediaOnWeb: vi.fn(),
  renderMediaOnWeb: vi.fn(),
}))
vi.mock('@remotion/web-renderer', () => renderer)

const story = buildStoryboard('Shuttle timing', 'The application polls every four seconds.')
const video = new Blob(['sample frames'], { type: 'video/mp4' })

beforeEach(() => {
  renderer.canRenderMediaOnWeb.mockReset().mockResolvedValue({ canRender: true })
  renderer.renderMediaOnWeb.mockReset().mockResolvedValue({ getBlob: async () => video })
})

describe('study video export', () => {
  it('exports the preview composition to a silent MP4 and reports progress', async () => {
    const controller = new AbortController()
    const progress = vi.fn()
    renderer.renderMediaOnWeb.mockImplementationOnce(async options => {
      options.onProgress({ progress: 0.42 })
      return { getBlob: async () => video }
    })

    const result = await exportStudyVideo(story, controller.signal, progress)
    expect(result).toEqual({ blob: video, extension: 'mp4' })
    expect(progress).toHaveBeenCalledWith(0.42)
    expect(renderer.canRenderMediaOnWeb).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      container: 'mp4', videoCodec: 'h264', width: videoWidth, height: videoHeight, muted: true,
    }))
    expect(renderer.renderMediaOnWeb).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      composition: expect.objectContaining({ fps: videoFps, durationInFrames: videoDuration(story) }),
      container: 'mp4', videoCodec: 'h264', muted: true, signal: controller.signal, inputProps: { story },
    }))
  })

  it('exports WebM when the MP4 encoder is unavailable or fails after its probe', async () => {
    const webm = new Blob(['frames'], { type: 'video/webm' })
    renderer.renderMediaOnWeb.mockResolvedValue({ getBlob: async () => webm })
    renderer.canRenderMediaOnWeb.mockResolvedValueOnce({ canRender: false })
    const run = () => exportStudyVideo(story, new AbortController().signal, vi.fn())
    await expect(run()).resolves.toEqual({ blob: webm, extension: 'webm' })
    renderer.renderMediaOnWeb.mockRejectedValueOnce(new Error('Hardware encoder stopped'))
    await expect(run()).resolves.toEqual({ blob: webm, extension: 'webm' })
    expect(renderer.renderMediaOnWeb).toHaveBeenLastCalledWith(expect.objectContaining({ container: 'webm', videoCodec: 'vp8' }))
  })

  it('explains unavailable browser encoding without attempting a render', async () => {
    renderer.canRenderMediaOnWeb.mockResolvedValue({ canRender: false })
    await expect(exportStudyVideo(story, new AbortController().signal, vi.fn())).rejects.toThrow(/cannot encode/)
    expect(renderer.renderMediaOnWeb).not.toHaveBeenCalled()
  })

  it('discards a late result on cancellation without starting a fallback render', async () => {
    const controller = new AbortController()
    const progress = vi.fn()
    renderer.renderMediaOnWeb.mockImplementationOnce(async options => {
      controller.abort()
      options.onProgress({ progress: 1 })
      return { getBlob: async () => video }
    })
    await expect(exportStudyVideo(story, controller.signal, progress)).rejects.toMatchObject({ name: 'AbortError' })
    expect(renderer.canRenderMediaOnWeb).toHaveBeenCalledTimes(1)
    expect(renderer.renderMediaOnWeb).toHaveBeenCalledTimes(1)
    expect(progress).not.toHaveBeenCalled()
  })
})
