/**
 * MediaKeepAlive - Enables audio playback from background/lock screen
 *
 * Uses MediaTick's source-swap technique:
 * - iOS/Android block NEW background audio playback
 * - But they permit SOURCE CHANGES on already-playing audio elements
 *
 * Strategy:
 * 1. Prime audio element with silent source at session start (user gesture)
 * 2. When timer completes, swap to real audio source
 * 3. Audio plays even from background because the element was already "playing"
 */

import { SILENT_AUDIO, createSilentAudio } from './media'
import { playRecording } from './playRecording'
import type { RecordingOptions } from './playRecording'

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

  /**
   * Prime an audio element for later source-swap
   * The primed element will be used for the outro audio
   */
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
