import { audioCatalog } from '../audioCatalog'
import { CUSTOM_FLOW, resolveSessionSteps } from '../phases/registry'
import type { SessionStep, SessionMode, Metadata } from '../types'
import { GUIDED_SESSIONS, selectedGuidedSession } from './guidedSessions'
import type { GuidedSession } from './guidedSessions'
import type { Preferences } from './preferences'

// The setup only offers fixed recordings. Legacy random chanting needs a
// metadata catalogue, but none of those paths can be selected by Preferences.
const metadata: Metadata = { chanting: { '2min': [], '5min': [] }, outro: 'outro.mp3', gong: 'gong.mp3' }

export const MIN_MINUTES = 1
export const MAX_MINUTES = 180
export const MIN_PRACTICE_SECONDS = 60
export type PlannedStep = SessionStep & { durationSeconds: number }

/** A setup preview and handoff to the existing player, not a playback clock. */
export interface SessionPlan {
  mode: SessionMode
  steps: PlannedStep[]
  totalSeconds: number
}
export type PlanResult = { ok: true; plan: SessionPlan } | { ok: false; message: string }

/**
 * Adapts the total selected in the UI to the player's existing silent-minutes
 * input. The phase registry still owns ordering, sources and fades. Audio plays
 * in full; buffering and Skip retain the player's existing timing behavior.
 */
export function buildSessionPlan(settings: Preferences, sessions: readonly GuidedSession[] = GUIDED_SESSIONS): PlanResult {
  const guided = settings.mode === 'guided'
  const flow = guided ? selectedGuidedSession(settings, sessions).flow : CUSTOM_FLOW
  const steps = resolveSessionSteps(flow, { ...settings, meditationMinutes: 0 }, metadata)
  const measured: PlannedStep[] = []
  for (const step of steps) {
    // Timers and recordings that know their length keep it; other recordings come from the catalog.
    const durationSeconds = step.durationSeconds
      ?? Object.values(audioCatalog).find(audio => audio.audioSrc === step.audioSrc)?.durationSeconds
    if (durationSeconds === undefined) {
      return { ok: false, message: 'The recording duration is unavailable. Please reload and try again.' }
    }
    measured.push({ ...step, durationSeconds })
  }
  if (guided) {
    if (measured.some(step => step.durationSeconds <= 0)) {
      return { ok: false, message: 'These recordings are longer than this session. Choose another session.' }
    }
    // Both time formats round up, so float noise such as 3600.0000000000005 would show 60:01.
    const totalSeconds = Math.round(sumDuration(measured) * 1e6) / 1e6
    return { ok: true, plan: { mode: 'guided', steps: measured, totalSeconds } }
  }
  const audioSeconds = sumDuration(measured)
  if (!Number.isInteger(settings.totalMinutes) || settings.totalMinutes < MIN_MINUTES || settings.totalMinutes > MAX_MINUTES) {
    return { ok: false, message: 'Choose a whole number from 1 to 180 minutes.' }
  }
  const totalSeconds = settings.totalMinutes * 60
  const minimum = Math.ceil((audioSeconds + MIN_PRACTICE_SECONDS) / 60)
  if (totalSeconds - audioSeconds < MIN_PRACTICE_SECONDS) {
    return { ok: false, message: `Choose at least ${minimum} minutes, or skip some recordings to leave time for silent practice.` }
  }
  const planned = measured.map(step => step.type === 'timer'
    ? { ...step, durationSeconds: totalSeconds - audioSeconds } : step)
  return { ok: true, plan: { mode: 'custom', steps: planned, totalSeconds } }
}

export function sumDuration(steps: readonly PlannedStep[]): number {
  return steps.reduce((sum, step) => sum + step.durationSeconds, 0)
}
