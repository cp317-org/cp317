import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion'
import { coverFrames, videoFps } from './storyboard'
import type { StudyStoryboard } from './storyboard'

const ink = '#172f46'
const paper = '#fcf6e7'
const coral = '#fc876f'
const seaGlass = '#b9dcce'
const serif = 'Baskervville, Georgia, "Times New Roman", serif'
const sans = '"DM Sans", Arial, sans-serif'
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const

function Cover({ story, frame }: { story: StudyStoryboard; frame: number }) {
  const slide = interpolate(frame, [0, 14], [12, 0], clamp)
  return <AbsoluteFill style={{ background: ink, color: paper, fontFamily: sans, overflow: 'hidden', textRendering: 'auto' }}>
    <div style={{ position: 'absolute', left: 52, top: 42, fontSize: 24, fontWeight: 700 }}>Studyspace</div>
    <div style={{ position: 'absolute', left: 52, top: 102, width: 856, height: 2, background: '#526474' }} />
    <div style={{ position: 'absolute', left: 52, top: 142, width: 585, height: 273, display: 'flex', flexDirection: 'column', justifyContent: 'center', transform: `translateY(${slide}px)` }}>
      <div style={{ fontSize: 20, color: seaGlass, marginBottom: 15, fontWeight: 700 }}>{story.isExcerpt ? 'Note highlights' : 'Study video'}</div>
      <div dir="auto" style={{ fontFamily: serif, fontSize: story.title.length > 28 ? 49 : 63, lineHeight: 1.1, letterSpacing: '-0.03em', overflowWrap: 'anywhere' }}>{story.title}</div>
    </div>
    <div aria-hidden="true" style={{ position: 'absolute', left: 690, top: 180, width: 158, height: 204, background: seaGlass, transform: 'rotate(-10deg)' }} />
    <div aria-hidden="true" style={{ position: 'absolute', left: 712 + slide, top: 169, width: 158, height: 204, background: paper, transform: 'rotate(6deg)' }}>
      <div style={{ position: 'absolute', left: 21, top: 0, bottom: 0, width: 2, background: coral }} />
      {[46, 76, 106, 136, 166].map(top => <div key={top} style={{ position: 'absolute', left: 0, right: 0, top, height: 1, background: '#a1b3b7' }} />)}
    </div>
    <div style={{ position: 'absolute', left: 52, top: 459, width: 856, height: 2, background: '#526474' }} />
    <div style={{ position: 'absolute', left: 52, top: 477, fontSize: 19, color: paper }}>{story.scenes.length} {story.scenes.length === 1 ? 'scene' : 'scenes'}</div>
  </AbsoluteFill>
}

export function StudyVideo({ story }: { story: StudyStoryboard }) {
  const frame = useCurrentFrame()
  if (frame < coverFrames || story.scenes.length === 0) return <Cover frame={frame} story={story} />

  let sceneFrame = frame - coverFrames
  let index = 0
  while (index < story.scenes.length - 1 && sceneFrame >= story.scenes[index].frames) {
    sceneFrame -= story.scenes[index].frames
    index++
  }
  const scene = story.scenes[index]
  const progress = Math.min(1, sceneFrame / (scene.frames - 1))
  const offset = interpolate(sceneFrame, [0, 9], [12, 0], clamp)
  const textSize = scene.frames <= 4 * videoFps ? 59 : scene.frames <= 6 * videoFps ? 51 : 44
  const trackWidth = (850 - (story.scenes.length - 1) * 7) / story.scenes.length

  return <AbsoluteFill style={{ background: paper, color: ink, fontFamily: sans, overflow: 'hidden', textRendering: 'auto' }}>
    <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 13, background: ink }} />
    <div dir="auto" style={{ position: 'absolute', top: 37, left: 55, width: 738, fontSize: 20, lineHeight: 1.2, fontWeight: 700, overflowWrap: 'anywhere' }}>{story.title}</div>
    <div style={{ position: 'absolute', top: 37, right: 55, fontSize: 20, color: '#465e6d' }}>{index + 1} / {story.scenes.length}</div>
    <div style={{ position: 'absolute', top: 99, left: 55, width: 850, height: 2, background: '#bfcdc4' }} />
    <div style={{ position: 'absolute', top: 123, left: 57, width: 839, height: 306, display: 'flex', flexDirection: 'column', justifyContent: 'center', transform: `translateY(${offset}px)` }}>
      {scene.heading && <div dir="auto" style={{ color: '#2e655b', fontWeight: 700, fontSize: 27, lineHeight: 1.15, marginBottom: 15, overflowWrap: 'anywhere' }}>{scene.heading}</div>}
      <div dir="auto" style={{ fontFamily: serif, fontSize: textSize, lineHeight: 1.13, letterSpacing: '-0.02em', overflowWrap: 'anywhere' }}>{scene.text}</div>
    </div>
    <div aria-hidden="true" style={{ display: 'flex', gap: 7, position: 'absolute', top: 473, left: 55 }}>
      {story.scenes.map((_, position) => <div key={position} style={{ width: trackWidth, height: 6, background: '#d8dfd4' }}>
        <div style={{ width: trackWidth * (position < index ? 1 : position === index ? progress : 0), height: 6, background: position === index ? '#b74c37' : ink }} />
      </div>)}
    </div>
  </AbsoluteFill>
}
