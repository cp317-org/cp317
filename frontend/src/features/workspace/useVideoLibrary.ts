import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../shared/api/request'
import { videoApi } from '../../shared/api/videos'
import type { Video } from '../../shared/api/videos'

export const videoMessage = (error: unknown) => error instanceof Error ? error.message : 'Could not complete the video request. Please try again.'
export const inProgress = (video: Video) => video.status === 'queued' || video.status === 'running'

export function useVideoLibrary(enabled: boolean) {
  const [rows, setRows] = useState<Video[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [accessDenied, setAccessDenied] = useState(false)
  const denied = useRef(false)
  const [revision, setRevision] = useState(0)
  const generation = useRef(0)

  useEffect(() => {
    if (!enabled || denied.current) return
    const version = ++generation.current
    let timer: number
    let delay = 2500
    async function read() {
      let again: boolean
      try {
        const result = await videoApi.list()
        if (generation.current !== version) return
        setAccessDenied(false)
        setRows(result)
        setError('')
        again = result.some(inProgress)
        delay = 2500
      } catch (reason) {
        if (generation.current !== version) return
        setError(videoMessage(reason))
        if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
          denied.current = true
          setAccessDenied(true)
          setRows([])
        }
        again = !(reason instanceof ApiError) || reason.status >= 500 || reason.status === 408 || reason.status === 429
        delay = Math.min(delay * 2, 30000)
      }
      setLoading(false)
      if (again) timer = window.setTimeout(read, delay)
    }
    void read()
    return () => { ++generation.current; window.clearTimeout(timer) }
  }, [enabled, revision])

  function refresh() {
    denied.current = false
    ++generation.current
    setRevision(value => value + 1)
  }

  function apply(video: Video) {
    if (denied.current) return
    setRows(current => current.some(item => item.id === video.id)
      ? current.map(item => item.id === video.id ? video : item)
      : [video, ...current])
    refresh()
  }

  function forget(id: string) {
    setRows(current => current.filter(item => item.id !== id))
    refresh()
  }

  return { rows, loading, error, accessDenied, refresh, apply, forget }
}

export type VideoLibrary = ReturnType<typeof useVideoLibrary>
