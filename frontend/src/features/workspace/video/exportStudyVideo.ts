import { StudyVideo } from './StudyVideo'
import { videoDuration, videoFps, videoHeight, videoWidth } from './storyboard'
import type { StudyStoryboard } from './storyboard'

const formats = [
  { container: 'mp4', videoCodec: 'h264' },
  { container: 'webm', videoCodec: 'vp8' },
] as const

export async function exportStudyVideo(
  story: StudyStoryboard,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
): Promise<{ blob: Blob; extension: 'mp4' | 'webm' }> {
  signal.throwIfAborted()
  const { canRenderMediaOnWeb, renderMediaOnWeb } = await import('@remotion/web-renderer')
  const inputProps = { story }
  const composition = {
    id: 'study-video',
    component: StudyVideo,
    defaultProps: inputProps,
    width: videoWidth,
    height: videoHeight,
    fps: videoFps,
    durationInFrames: videoDuration(story),
  }
  const settings = { muted: true, outputTarget: 'arraybuffer' } as const
  let renderError: unknown

  for (const format of formats) {
    signal.throwIfAborted()
    try {
      const support = await canRenderMediaOnWeb({
        ...format, ...settings, width: videoWidth, height: videoHeight,
      })
      signal.throwIfAborted()
      if (!support.canRender) continue

      // Some hardware encoders pass the browser's codec probe and then fail during rendering.
      const result = await renderMediaOnWeb({
        ...format, ...settings, composition, inputProps, signal,
        onProgress: ({ progress }) => { if (!signal.aborted) onProgress(progress) },
        licenseKey: import.meta.env.VITE_REMOTION_LICENSE_KEY || 'free-license',
        isProduction: import.meta.env.PROD,
      })
      signal.throwIfAborted()
      const blob = await result.getBlob()
      signal.throwIfAborted()
      if (blob.size === 0) throw new Error('The encoder returned an empty file.')
      return { blob, extension: format.container }
    } catch (error) {
      signal.throwIfAborted()
      renderError = error
    }
  }
  if (renderError) {
    throw new Error('Video export failed. Try again or open this note in another browser.', { cause: renderError })
  }
  throw new Error('This browser cannot encode the video. Try Safari 26 or later, or a current version of Chrome or Firefox.')
}
