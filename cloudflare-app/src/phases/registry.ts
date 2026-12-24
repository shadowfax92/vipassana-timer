import { gongPhase } from './gong'
import { introPhase } from './intro'
import { instructionsPhase } from './instructions'
import { meditationPhase } from './meditation'
import { mettaPhase } from './metta'
import { outroChantingPhase } from './outro-chanting'
import { outroPhase } from './outro'
import type { PhaseDefinition } from './types'
import type { SessionConfig, SessionStep, Metadata } from '../types'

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

export function resolveSessionSteps(flow: readonly FlowStep[], config: SessionConfig, metadata: Metadata): SessionStep[] {
  return flow
    .map(({ resolve, ...definition }) => ({ ...definition, ...resolve(config, metadata) }))
    .filter(step => step.enabled)
    .map((step, index, steps) => {
      const { fadeInAudioSrc, ...resolvedStep } = step
      const previous = steps[index - 1]
      // Fade only the voice that returns after silent practice, whether a timer or a recording kept the silence.
      if (fadeInAudioSrc && (previous?.type === 'timer' || previous?.endsInSilentPractice)) {
        return { ...resolvedStep, audioSrc: fadeInAudioSrc }
      }
      return resolvedStep
    })
}
