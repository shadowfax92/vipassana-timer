import { audioCatalog } from '../audioCatalog'
import { gongPhase } from '../phases/gong'
import { outroPhase } from '../phases/outro'
import { FULL_SITTING_FLOW } from '../phases/registry'
import type { FlowStep } from '../phases/registry'
import type { Recording } from '../types'
import type { Preferences } from './preferences'
import { formatDuration } from './time'

export const GUIDED_SESSION_IDS = ['three-body-scans', 'two-slow-body-scans', 'original-sitting', 'full-sitting'] as const
export type GuidedSessionId = typeof GUIDED_SESSION_IDS[number]

/** A Guided tab entry: its fixed steps and the controls it shows. */
export interface GuidedSession {
  id: GuidedSessionId
  name: string
  summary: string
  note?: string
  instructions: boolean
  flow: readonly FlowStep[]
}

const BODY_SCAN_SECONDS = 3600
const openingGong: FlowStep = { ...gongPhase, id: 'gong', label: 'Opening gong' }

function recordingStep(id: string, label: string, { audioSrc, durationSeconds }: Recording): FlowStep {
  return { id, label, type: 'audio', resolve: () => ({ enabled: true, audioSrc, durationSeconds }) }
}

function silenceStep(id: string, durationSeconds: number): FlowStep {
  return { id, label: 'Silent practice', type: 'timer', resolve: () => ({ enabled: true, durationSeconds }) }
}

/** Scans with silence after each. The last silence takes what is left of the hour, counted with the gong. */
export function bodyScanSession({ id, name, summary, settle, scanFirst, scanAgain, scans, silenceSeconds }: {
  id: GuidedSessionId
  name: string
  summary: string
  settle: Recording
  scanFirst: Recording
  scanAgain: Recording
  scans: number
  silenceSeconds: number
}): GuidedSession {
  const lastSilenceSeconds = BODY_SCAN_SECONDS - audioCatalog.gong.durationSeconds - settle.durationSeconds
    - scanFirst.durationSeconds - (scans - 1) * (scanAgain.durationSeconds + silenceSeconds)
    - audioCatalog.closingFadeIn.durationSeconds
  return {
    id, name, summary, instructions: false,
    flow: [
      openingGong,
      recordingStep('settle', 'Settling on the breath', settle),
      ...Array.from({ length: scans }, (_, index) => [
        recordingStep(`scan_${index + 1}`, `Body scan ${index + 1} of ${scans}`, index === 0 ? scanFirst : scanAgain),
        silenceStep(`silence_${index + 1}`, index === scans - 1 ? lastSilenceSeconds : silenceSeconds),
      ]).flat(),
      // Follows a timer, so it plays the closing's fade-in copy.
      { ...outroPhase, id: 'closing', label: 'Closing chant' },
    ],
  }
}

/** The gong, then one continuous recording. */
export function originalSitting(recording: Recording): GuidedSession {
  return {
    id: 'original-sitting',
    name: `Vipassana · original sitting · ${formatDuration(recording.durationSeconds)}`,
    summary: 'One continuous recording of the sitting.',
    note: 'The full recording plays without a time limit.',
    instructions: false,
    flow: [openingGong, recordingStep('sitting', 'Guided sitting', recording)],
  }
}

/** Dropdown order. The first entry is the default. */
export const GUIDED_SESSIONS: readonly GuidedSession[] = [
  bodyScanSession({
    id: 'three-body-scans', name: 'Vipassana · 3 body scans · 60 min', summary: 'Three guided scans, with silence after each.',
    settle: audioCatalog.bodyScanSettle, scanFirst: audioCatalog.bodyScanFirst10, scanAgain: audioCatalog.bodyScanAgain10,
    scans: 3, silenceSeconds: 480,
  }),
  bodyScanSession({
    id: 'two-slow-body-scans', name: 'Vipassana · 2 slow body scans · 60 min', summary: 'Two slow guided scans, with silence after each.',
    settle: audioCatalog.bodyScanSettle, scanFirst: audioCatalog.bodyScanFirst15, scanAgain: audioCatalog.bodyScanAgain15,
    scans: 2, silenceSeconds: 720,
  }),
  {
    id: 'full-sitting', name: 'Vipassana · full sitting', summary: 'A complete sitting with S. N. Goenka.',
    note: 'The full recording plays without a time limit.', instructions: true, flow: FULL_SITTING_FLOW,
  },
]

/** A saved entry this build does not offer falls back to the first entry. */
export function selectedGuidedSession(preferences: Pick<Preferences, 'guidedSession'>,
  sessions: readonly GuidedSession[] = GUIDED_SESSIONS): GuidedSession {
  return sessions.find(session => session.id === preferences.guidedSession) ?? sessions[0]
}
