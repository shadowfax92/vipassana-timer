import type { SessionConfig, Metadata } from '../types'

export interface ResolvedPhase {
  enabled: boolean
  // A selected recording can name itself in both the preview and active player.
  label?: string
  audioSrc?: string
  durationSeconds?: number
  fadeInSeconds?: number
}

export interface PhaseDefinition {
  label: string
  type: 'audio' | 'timer'
  fadeInSeconds?: number
  fadeInAudioSrc?: string
  /**
   * The recording's own last minutes are silent practice, so the next voice fades in as it does after a timer.
   * Body scans also end quietly, but only for seconds, and leave this unset: the closing after a scan plays plain.
   */
  endsInSilentPractice?: boolean
  resolve: (config: SessionConfig, metadata: Metadata) => ResolvedPhase
}
