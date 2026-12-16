import { SILENT_AUDIO, createSilentAudio } from './media'
import { playRecording } from './playRecording'
import type { RecordingOptions } from './playRecording'

/** Prime an element during the Start gesture and reuse it across the session.
 * A source swap avoids relying on permission to start a new element later.
 * The browser can still interrupt playback or suspend the page. */
export class MediaKeepAlive {
  private silentAudio: HTMLAudioElement | null = null
  private primedAudio: HTMLAudioElement | null = null
  private active = false
  private playback: AbortController | null = null

  /**
   * Start keeping media session alive
   * MUST be called from user gesture (click/touch)
   */
  async start(): Promise<void> {
    if (this.active) return

    this.silentAudio = createSilentAudio()

    try {
      await this.silentAudio.play()
      this.active = true
      console.log('[MediaKeepAlive] Silent audio started')
    } catch (err) {
      console.error('[MediaKeepAlive] Failed to start:', err)
    }
  }

  /** Recordings and retries share this element until the session ends. */
  async primeForSwap(audioElement: HTMLAudioElement): Promise<void> {
    if (!this.active) {
      console.warn('[MediaKeepAlive] Call start() first')
      return
    }

    audioElement.src = SILENT_AUDIO
    audioElement.loop = true
    audioElement.volume = 0.01

    try {
      await audioElement.play()
      this.primedAudio = audioElement
      console.log('[MediaKeepAlive] Audio element primed for swap')
    } catch (err) {
      console.error('[MediaKeepAlive] Failed to prime:', err)
    }
  }

  /** Reuse the element primed by the Start gesture, including between recordings. */
  swapAndPlay(src: string, options: RecordingOptions): Promise<'ended' | 'cancelled'> {
    this.playback?.abort()
    if (!this.primedAudio) return Promise.reject(new Error('Audio could not be prepared'))
    this.playback = new AbortController()
    return playRecording(this.primedAudio, src, options, this.playback.signal)
  }

  /** Skip keeps the element primed for another recording or a stretch of silence. */
  stopPlayback(): void {
    this.playback?.abort()
    this.playback = null
    if (this.primedAudio) {
      this.primedAudio.pause()
      this.primedAudio.src = SILENT_AUDIO
      this.primedAudio.loop = true
      this.primedAudio.volume = 0.01
      this.primedAudio.play().catch(() => {})
    }
  }

  stop(): void {
    this.playback?.abort()
    this.playback = null
    if (this.silentAudio) {
      this.silentAudio.pause()
      this.silentAudio.src = ''
      this.silentAudio = null
    }

    if (this.primedAudio) {
      this.primedAudio.pause()
      this.primedAudio.removeAttribute('src')
      this.primedAudio.load()
      this.primedAudio = null
    }

    this.active = false
  }

  isActive(): boolean {
    return this.active
  }
}
