import type { AudioProgress } from '../types'

/** Per-recording settings and observer. Progress carries only the current attempt’s action. */
export interface RecordingOptions {
  volume?: number
  loop?: boolean
  fadeInSeconds?: number
  onProgress: (progress: AudioProgress) => void
}

const STALL_MS = 5000
const SEEK_TOLERANCE_SECONDS = 0.25
type Recovery = NonNullable<AudioProgress['recovery']>

/** Before metadata WebKit can echo the requested seek, then briefly report zero.
 * Keep the last good position until there is decoded data at the target. */
function restorePosition(audio: HTMLAudioElement, target: number) {
  let state: 'waiting' | 'correcting' | 'ready' | 'failed' = 'waiting'

  function seek() {
    try {
      audio.currentTime = target
    } catch {
      state = 'failed'
    }
  }

  // Seek even at zero. WebKit can retain a cancelled seek across sources
  // or include paused time on resume.
  seek()
  return () => {
    if (state === 'ready' || state === 'failed') return state
    if (audio.readyState < audio.HAVE_CURRENT_DATA || audio.seeking) return state
    if (audio.currentTime >= target - SEEK_TOLERANCE_SECONDS) {
      state = 'ready'
      return state
    }

    // Only one corrective seek. If it fails, avoid replaying earlier minutes
    // from zero and let the listener retry the original target.
    const ranges = audio.seekable
    for (let i = 0; state === 'waiting' && i < ranges.length; i++) {
      if (ranges.start(i) <= target && target <= ranges.end(i)) {
        state = 'correcting'
        seek()
        return state
      }
    }
    state = 'failed'
    return state
  }
}

/** External playback can resume after the original play promise rejected.
 * Follow the element's playing event and media position for each runtime fade. */
function prepareVolume(audio: HTMLAudioElement, position: number, volume: number, seconds: number, signal: AbortSignal) {
  const volumeAt = (time: number) => seconds > 0 ? volume * Math.min(1, time / seconds) : volume
  audio.volume = volumeAt(position)
  if (position >= seconds) return

  let fade: number | undefined
  const stop = () => {
    clearInterval(fade)
    fade = undefined
  }
  signal.addEventListener('abort', stop)
  audio.addEventListener('playing', () => {
    if (fade !== undefined || audio.paused || audio.ended) return
    fade = window.setInterval(() => {
      if (signal.aborted || audio.paused) return stop()
      audio.volume = volumeAt(audio.currentTime)
      if (audio.currentTime >= seconds) stop()
    }, 100)
  }, { signal })
}

/** Own one recording on the session's primed element. Native play only signals
 * startup. The session waits for the recording's end, cancellation or failure. */
export function playRecording(audio: HTMLAudioElement, src: string, options: RecordingOptions,
  cancelled: AbortSignal): Promise<'ended' | 'cancelled'> {
  const { volume = 1, fadeInSeconds = 0, onProgress } = options
  const source = new URL(src, document.baseURI).href
  let position = 0
  let duration = 0

  return new Promise((resolve, reject) => {
    function start(action: 'start' | Recovery['kind']) {
      const attempt = new AbortController()
      const { signal } = attempt
      const current = () => !signal.aborted && audio.src === source
      let recovery: Recovery | null = null
      let lastMovement = performance.now()
      let interrupted = false

      const finish = (outcome: 'ended' | 'cancelled') => {
        attempt.abort()
        resolve(outcome)
      }
      const fail = (error: unknown) => {
        if (!current()) return
        attempt.abort()
        reject(error)
      }
      cancelled.addEventListener('abort', () => finish('cancelled'), { signal })

      // A rendered button can outlive its offer. Recheck the media, then retire
      // this attempt synchronously so a second tap cannot start it again.
      function offer(kind: Recovery['kind']) {
        if (recovery?.kind === kind) return
        const run = () => {
          if (!current()) return
          sample()
          if (recovery?.run !== run || audio.ended || audio.error) return
          attempt.abort()
          start(kind)
        }
        recovery = { kind, run }
      }

      function sample() {
        if (!current() || audio.ended || audio.error) return
        const previous = { position, duration, recovery }
        if (Number.isFinite(audio.duration) && audio.duration > 0) duration = audio.duration
        const restored = checkPosition()
        if (restored === 'ready' && Number.isFinite(audio.currentTime)) position = audio.currentTime

        // A stalled fetch can still have buffered audio. Only media movement
        // (or returning from a pause) buys another grace period.
        const now = performance.now()
        if (restored === 'failed') {
          // Our own pause protects the saved target and must never offer Resume.
          if (!audio.paused) audio.pause()
          offer('retry')
        } else if (audio.paused) {
          interrupted = true
          offer('resume')
        } else if (position > previous.position || recovery?.kind === 'resume') {
          lastMovement = now
          recovery = null
        } else if (now - lastMovement >= STALL_MS) offer('retry')

        if (position !== previous.position || duration !== previous.duration || recovery !== previous.recovery) {
          onProgress({ current: position, duration, recovery })
        }
      }

      for (const event of ['timeupdate', 'loadedmetadata', 'playing', 'seeked', 'play', 'pause']) {
        audio.addEventListener(event, sample, { signal })
      }
      // Start the monitor before metadata or play fulfillment. Foregrounding
      // resamples the element and never initiates playback on its own.
      const monitor = window.setInterval(sample, 1000)
      signal.addEventListener('abort', () => clearInterval(monitor))
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') sample()
      }, { signal })
      audio.addEventListener('ended', () => {
        if (current() && audio.ended) finish('ended')
      }, { signal })
      audio.addEventListener('error', () => {
        if (audio.error) fail(new Error(`Failed to play ${src}`))
      }, { signal })

      if (action === 'start') {
        audio.src = source
        audio.loop = options.loop ?? false
      }
      onProgress({ current: position, duration, recovery: null })
      prepareVolume(audio, position, volume, fadeInSeconds, signal)
      if (action !== 'resume') audio.load()
      const checkPosition = restorePosition(audio, position)
      // Keep play in the original tap, before any asynchronous handoff.
      audio.play().catch(error => {
        if (!current()) return
        // A pause may reject this request after an external media control
        // has already resumed it. Preserve genuine errors from this attempt.
        if (error?.name === 'AbortError' && (audio.paused || interrupted) && !audio.error) sample()
        else fail(error)
      })
    }

    start('start')
  })
}
