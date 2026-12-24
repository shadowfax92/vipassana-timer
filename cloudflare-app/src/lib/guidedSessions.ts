import { audioCatalog } from '../audioCatalog'
import { gongPhase } from '../phases/gong'
import { outroPhase } from '../phases/outro'
import type { FlowStep } from '../phases/registry'
import type { Recording, SessionConfig } from '../types'
import type { Preferences } from './preferences'
import { formatDuration } from './time'

export const BUILD_YOUR_OWN = 'build-your-own'
export type GuidedSessionId = 'three-body-scans' | 'two-slow-body-scans' | 'original-sitting' | typeof BUILD_YOUR_OWN

export interface RecordedSession {
  id: Exclude<GuidedSessionId, typeof BUILD_YOUR_OWN>
  name: string
  summary: string
  note?: string
  detailsNote: string
  flow: readonly FlowStep[]
}
interface BuiltSession {
  id: typeof BUILD_YOUR_OWN
  name: string
  detailsNote: string
}
export type GuidedSession = RecordedSession | BuiltSession

export const SCAN_MINUTES = [10, 20] as const
export type ScanMinutes = typeof SCAN_MINUTES[number]
/** Anapana has one length. It is still saved with the part, so a second length can be added without a rule for older cookies. */
export const ANAPANA_MINUTES = 10
export type ScanKind = 'scan-down' | 'scan-up'
export type SessionPart = { kind: 'silence'; minutes: number } | { kind: 'anapana'; minutes: typeof ANAPANA_MINUTES }
  | { kind: ScanKind; minutes: ScanMinutes }
export type PartKind = SessionPart['kind']
export const PART_LABELS: Record<PartKind, string> = {
  silence: 'Silent practice', anapana: 'Anapana instructions',
  'scan-down': 'Body scan · head to feet', 'scan-up': 'Body scan · feet to head',
}
export const MAX_PARTS = 12

const FINISH_IS_ESTIMATE = 'The finish time is an estimate.'

const HOUR_SECONDS = 3600
const SKIPPED_GONG_SECONDS = 60
const openingGong: FlowStep = { ...gongPhase, id: 'gong', label: 'Opening gong' }
const closingChant: FlowStep = { ...outroPhase, id: 'closing', label: 'Closing chant' }

function recordingStep(id: string, label: string, { audioSrc, durationSeconds }: Recording): FlowStep {
  return { id, label, type: 'audio', resolve: () => ({ enabled: true, audioSrc, durationSeconds }) }
}

function silenceStep(id: string, seconds: (config: SessionConfig) => number): FlowStep {
  return { id, label: PART_LABELS.silence, type: 'timer', resolve: config => ({ enabled: true, durationSeconds: seconds(config) }) }
}

export function bodyScanSession({ id, name, summary, settle, scanFirst, scanAgain, scans, silenceSeconds }: {
  id: RecordedSession['id']
  name: string
  summary: string
  settle: Recording
  scanFirst: Recording
  scanAgain: Recording
  scans: number
  silenceSeconds: number
}): RecordedSession {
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
      closingChant,
    ],
  }
}

function originalSitting(recording: Recording): RecordedSession {
  return {
    id: 'original-sitting',
    name: `Vipassana · original sitting · ${formatDuration(recording.durationSeconds)}`,
    summary: 'One continuous recording of the sitting.',
    note: 'The full recording plays without a time limit.',
    detailsNote: `${FINISH_IS_ESTIMATE} Your full recording will play.`,
    flow: [openingGong, recordingStep('sitting', 'Guided sitting', recording)],
  }
}

export const THREE_BODY_SCANS = bodyScanSession({
  id: 'three-body-scans', name: 'Vipassana · 3 body scans · 60 min', summary: 'Three guided scans, with silence after each.',
  settle: audioCatalog.bodyScanSettle, scanFirst: audioCatalog.bodyScanFirst10, scanAgain: audioCatalog.bodyScanAgain10,
  scans: 3, silenceSeconds: 480,
})

export const GUIDED_SESSIONS: readonly GuidedSession[] = [
  bodyScanSession({
    id: 'two-slow-body-scans', name: 'Vipassana · 2 slow body scans · 60 min', summary: 'Two slow guided scans, with silence after each.',
    settle: audioCatalog.bodyScanSettle, scanFirst: audioCatalog.bodyScanFirst20, scanAgain: audioCatalog.bodyScanAgain20,
    scans: 2, silenceSeconds: 420,
  }),
  originalSitting(audioCatalog.originalSitting),
  { id: BUILD_YOUR_OWN, name: 'Build your own', detailsNote: FINISH_IS_ESTIMATE },
]

export function selectedGuidedSession(preferences: Pick<Preferences, 'guidedSession'>,
  sessions: readonly GuidedSession[] = GUIDED_SESSIONS): GuidedSession {
  return sessions.find(session => session.id === preferences.guidedSession) ?? sessions[0]
}

export interface ResolvedPart {
  label: string
  seconds: number
  recording?: Recording
  /** Carried onto the part's step; see PhaseDefinition. */
  endsInSilentPractice?: boolean
}

const SCAN_RECORDINGS: Record<ScanKind, Record<ScanMinutes, Record<'first' | 'again', Recording>>> = {
  'scan-down': {
    10: { first: audioCatalog.bodyScanDownFirst10, again: audioCatalog.bodyScanDownAgain10 },
    20: { first: audioCatalog.bodyScanFirst20, again: audioCatalog.bodyScanAgain20 },
  },
  'scan-up': {
    10: { first: audioCatalog.bodyScanUp10, again: audioCatalog.bodyScanUp10 },
    20: { first: audioCatalog.bodyScanUp20, again: audioCatalog.bodyScanUp20 },
  },
}

/** The first head-to-feet scan plays the first recording; later ones assume an earlier scan. */
export function resolveParts(parts: readonly SessionPart[]): ResolvedPart[] {
  let scannedDown = false
  return parts.map(part => {
    const label = PART_LABELS[part.kind]
    if (part.kind === 'silence') return { label, seconds: part.minutes * 60 }
    if (part.kind === 'anapana') {
      // Seven minutes of voice, then recorded silence to 10:00. One recording keeps this part one step in the player.
      const recording = audioCatalog.anapanaInstructions10
      return { label, seconds: recording.durationSeconds, recording, endsInSilentPractice: true }
    }
    const recording = SCAN_RECORDINGS[part.kind][part.minutes][scannedDown ? 'again' : 'first']
    if (part.kind === 'scan-down') scannedDown = true
    return { label, seconds: recording.durationSeconds, recording }
  })
}

export function partStepId(index: number): string {
  return `part_${index + 1}`
}

const openingPrayer = recordingStep('opening_prayer', 'Opening prayer', audioCatalog.openingPrayer)
const closingPrayer: FlowStep = {
  id: 'closing_prayer', label: 'Closing prayer', type: 'audio', fadeInAudioSrc: audioCatalog.closingPrayerFadeIn.audioSrc,
  resolve: () => ({ enabled: true, audioSrc: audioCatalog.closingPrayer.audioSrc }),
}

export function builtSessionFlow(parts: readonly SessionPart[],
  { enableOpeningPrayer, enableClosingPrayer }: Pick<Preferences, 'enableOpeningPrayer' | 'enableClosingPrayer'>): FlowStep[] {
  return [
    openingGong,
    ...enableOpeningPrayer ? [openingPrayer] : [],
    ...resolveParts(parts).map(({ label, seconds, recording, endsInSilentPractice }, index) => recording
      ? { ...recordingStep(partStepId(index), label, recording), endsInSilentPractice }
      : silenceStep(partStepId(index), () => seconds)),
    ...enableClosingPrayer ? [closingPrayer] : [],
    closingChant,
  ]
}
