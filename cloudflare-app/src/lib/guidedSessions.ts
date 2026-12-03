import { audioCatalog } from '../audioCatalog'
import { gongPhase } from '../phases/gong'
import { outroPhase } from '../phases/outro'
import type { FlowStep } from '../phases/registry'
import type { Recording, SessionConfig } from '../types'
import type { Preferences } from './preferences'
import { formatDuration } from './time'

export type GuidedSessionId = 'three-body-scans' | 'two-slow-body-scans' | 'original-sitting'

export interface GuidedSession {
  id: GuidedSessionId
  name: string
  summary: string
  note?: string
  detailsNote: string
  flow: readonly FlowStep[]
}

const FINISH_IS_ESTIMATE = 'The finish time is an estimate.'

const HOUR_SECONDS = 3600
const SKIPPED_GONG_SECONDS = 60
const openingGong: FlowStep = { ...gongPhase, id: 'gong', label: 'Opening gong' }

function recordingStep(id: string, label: string, { audioSrc, durationSeconds }: Recording): FlowStep {
  return { id, label, type: 'audio', resolve: () => ({ enabled: true, audioSrc, durationSeconds }) }
}

function silenceStep(id: string, seconds: (config: SessionConfig) => number): FlowStep {
  return { id, label: 'Silent practice', type: 'timer', resolve: config => ({ enabled: true, durationSeconds: seconds(config) }) }
}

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
  const partsSeconds = settle.durationSeconds + scanFirst.durationSeconds
    + (scans - 1) * (scanAgain.durationSeconds + silenceSeconds) + audioCatalog.closingFadeIn.durationSeconds
  const lastSilence = ({ enableGong }: SessionConfig) =>
    HOUR_SECONDS - (enableGong ? audioCatalog.gong.durationSeconds : SKIPPED_GONG_SECONDS) - partsSeconds
  return {
    id, name, summary, detailsNote: FINISH_IS_ESTIMATE,
    flow: [
      openingGong,
      recordingStep('settle', 'Settling on the breath', settle),
      ...Array.from({ length: scans }, (_, index) => [
        recordingStep(`scan_${index + 1}`, `Body scan ${index + 1} of ${scans}`, index === 0 ? scanFirst : scanAgain),
        silenceStep(`silence_${index + 1}`, index === scans - 1 ? lastSilence : () => silenceSeconds),
      ]).flat(),
      { ...outroPhase, id: 'closing', label: 'Closing chant' },
    ],
  }
}

function originalSitting(recording: Recording): GuidedSession {
  return {
    id: 'original-sitting',
    name: `Vipassana · original sitting · ${formatDuration(recording.durationSeconds)}`,
    summary: 'One continuous recording of the sitting.',
    note: 'The full recording plays without a time limit.',
    detailsNote: `${FINISH_IS_ESTIMATE} Your full recording will play.`,
    flow: [openingGong, recordingStep('sitting', 'Guided sitting', recording)],
  }
}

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
  originalSitting(audioCatalog.originalSitting),
]

export function selectedGuidedSession(preferences: Pick<Preferences, 'guidedSession'>,
  sessions: readonly GuidedSession[] = GUIDED_SESSIONS): GuidedSession {
  return sessions.find(session => session.id === preferences.guidedSession) ?? sessions[0]
}
