import { audioCatalog } from '../audioCatalog'
import { gongPhase } from '../phases/gong'
import { outroPhase } from '../phases/outro'
import type { FlowStep } from '../phases/registry'
import type { Recording, SessionConfig } from '../types'
import type { Preferences } from './preferences'
import { formatDuration } from './time'

export type GuidedSessionId = 'three-body-scans' | 'two-slow-body-scans' | 'original-sitting'

/** A Guided tab entry with its fixed steps. */
export interface GuidedSession {
  id: GuidedSessionId
  name: string
  summary: string
  note?: string
  flow: readonly FlowStep[]
}

const HOUR_SECONDS = 3600
/** A skipped gong takes exactly a minute off: 59:00. */
const SKIPPED_GONG_SECONDS = 60
const openingGong: FlowStep = { ...gongPhase, id: 'gong', label: 'Opening gong' }

function recordingStep(id: string, label: string, { audioSrc, durationSeconds }: Recording): FlowStep {
  return { id, label, type: 'audio', resolve: () => ({ enabled: true, audioSrc, durationSeconds }) }
}

function silenceStep(id: string, seconds: (config: SessionConfig) => number): FlowStep {
  return { id, label: 'Silent practice', type: 'timer', resolve: config => ({ enabled: true, durationSeconds: seconds(config) }) }
}

/** Scans with silence after each. The last silence ends the sitting at 60:00, or 59:00 with the gong skipped. */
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
    id, name, summary,
    flow: [
      openingGong,
      recordingStep('settle', 'Settling on the breath', settle),
      ...Array.from({ length: scans }, (_, index) => [
        recordingStep(`scan_${index + 1}`, `Body scan ${index + 1} of ${scans}`, index === 0 ? scanFirst : scanAgain),
        silenceStep(`silence_${index + 1}`, index === scans - 1 ? lastSilence : () => silenceSeconds),
      ]).flat(),
      // Follows a timer, so it plays the closing's fade-in copy.
      { ...outroPhase, id: 'closing', label: 'Closing chant' },
    ],
  }
}

/** The gong, then one continuous recording. Like the body scans, the name counts the gong. */
export function originalSitting(recording: Recording): GuidedSession {
  return {
    id: 'original-sitting',
    name: `Vipassana · original sitting · ${formatDuration(audioCatalog.gong.durationSeconds + recording.durationSeconds)}`,
    summary: 'One continuous recording of the sitting.',
    note: 'The full recording plays without a time limit.',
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
]

/** A saved entry this build does not offer falls back to the first entry. */
export function selectedGuidedSession(preferences: Pick<Preferences, 'guidedSession'>,
  sessions: readonly GuidedSession[] = GUIDED_SESSIONS): GuidedSession {
  return sessions.find(session => session.id === preferences.guidedSession) ?? sessions[0]
}
