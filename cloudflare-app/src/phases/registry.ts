import { gongPhase } from './gong'
import { introPhase } from './intro'
import { instructionsPhase } from './instructions'
import { meditationPhase } from './meditation'
import { mettaPhase } from './metta'
import { outroChantingPhase } from './outro-chanting'
import { outroPhase } from './outro'
import { guidedPhase } from './guided'
import type { PhaseDefinition } from './types'
import type { SessionConfig, SessionStep, Metadata } from '../types'

/** One phase may appear several times in a flow; each step id stays unique. */
export type FlowStep = PhaseDefinition & { id: string }

export const CUSTOM_FLOW: readonly FlowStep[] = [
  { ...gongPhase, id: 'gong' },
  { ...introPhase, id: 'intro' },
  { ...instructionsPhase, id: 'instructions' },
  { ...meditationPhase, id: 'meditation' },
  { ...outroChantingPhase, id: 'outro_chanting' },
  { ...mettaPhase, id: 'metta' },
  { ...outroPhase, id: 'outro' },
]

export const FULL_SITTING_FLOW: readonly FlowStep[] = [
  { ...gongPhase, id: 'gong' },
  { ...guidedPhase, id: 'guided' },
]

export function resolveSessionSteps(flow: readonly FlowStep[], config: SessionConfig, metadata: Metadata): SessionStep[] {
  return flow
    .map(({ resolve, ...definition }) => ({ ...definition, ...resolve(config, metadata) }))
    .filter(step => step.enabled)
    .map((step, index, steps) => {
      const { fadeInAudioSrc, ...resolvedStep } = step
      // Fade only the voice that returns after the silent meditation.
      if (fadeInAudioSrc && steps[index - 1]?.type === 'timer') {
        return { ...resolvedStep, audioSrc: fadeInAudioSrc }
      }
      return resolvedStep
    })
}
