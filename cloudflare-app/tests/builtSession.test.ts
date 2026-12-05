import { describe, expect, it } from 'vitest'
import { audioCatalog } from '../src/audioCatalog'
import { MAX_PARTS, PART_LABELS, resolveParts } from '../src/lib/guidedSessions'
import type { SessionPart } from '../src/lib/guidedSessions'
import { defaultPreferences } from '../src/lib/preferences'
import { buildSessionPlan, outlineProgress, TOO_LONG_MESSAGE } from '../src/lib/sessionPlan'
import type { SessionPlan } from '../src/lib/sessionPlan'
import { formatCountdown, formatDuration, roundDurations } from '../src/lib/time'

const silence = (minutes: number): SessionPart => ({ kind: 'silence', minutes })
const down: SessionPart = { kind: 'scan-down' }
const up: SessionPart = { kind: 'scan-up' }
const EXAMPLE = [silence(10), down, silence(10), up]

const built = (builtSession: SessionPart[], enableGong = true) =>
  buildSessionPlan({ ...defaultPreferences(), mode: 'guided', guidedSession: 'build-your-own', builtSession, enableGong })

function plan(parts: SessionPart[], enableGong = true): SessionPlan {
  const result = built(parts, enableGong)
  if (!result.ok) throw new Error(result.message)
  return result.plan
}

describe('built sessions', () => {
  it('plays the gong, each part in order and the closing chant, under the same names everywhere', () => {
    const { steps, totalSeconds, outline } = plan(EXAMPLE)
    expect(steps.map(step => step.label)).toEqual(['Opening gong', 'Silent practice', 'Body scan · head to feet',
      'Silent practice', 'Body scan · feet to head', 'Closing chant'])
    expect(steps.map(step => step.audioSrc)).toEqual(['/audio/gong.mp3', undefined, '/audio/body-scan/scan-first-20min.mp3',
      undefined, '/audio/body-scan/scan-up-20min.mp3', '/audio/outro.mp3'])
    expect(steps.map(step => step.durationSeconds)).toEqual([audioCatalog.gong.durationSeconds, 600,
      audioCatalog.bodyScanFirst20.durationSeconds, 600, audioCatalog.bodyScanUp20.durationSeconds, audioCatalog.closing.durationSeconds])
    expect(totalSeconds).toBeCloseTo(steps.reduce((sum, step) => sum + step.durationSeconds, 0), 6)
    expect(outline?.map(id => steps.find(step => step.id === id)?.label)).toEqual(resolveParts(EXAMPLE).map(part => part.label))
    expect(resolveParts(EXAMPLE).map(part => part.label)).toEqual(EXAMPLE.map(part => PART_LABELS[part.kind]))
  })

  it('shows the parts, total and Start minutes from the recordings', () => {
    const { steps, totalSeconds } = plan(EXAMPLE)
    const rows = roundDurations(steps.map(step => step.durationSeconds))
    expect(steps.map((step, index) => `${step.label} ${formatCountdown(rows[index])}`)).toEqual(['Opening gong 01:01',
      'Silent practice 10:00', 'Body scan · head to feet 20:00', 'Silent practice 10:00', 'Body scan · feet to head 20:00', 'Closing chant 01:32'])
    expect([formatCountdown(totalSeconds), formatDuration(totalSeconds)]).toEqual(['62:33', '63 min'])
    expect(resolveParts(EXAMPLE).map(part => formatDuration(part.seconds))).toEqual(['10 min', '20 min', '10 min', '20 min'])
  })

  it('plays the first head-to-feet recording once, then the again recording', () => {
    const scans = plan([up, down, silence(5), down, up, down]).steps.filter(step => step.type === 'audio').slice(1, -1)
    expect(scans.map(step => step.audioSrc)).toEqual([audioCatalog.bodyScanUp20, audioCatalog.bodyScanFirst20,
      audioCatalog.bodyScanAgain20, audioCatalog.bodyScanUp20, audioCatalog.bodyScanAgain20].map(recording => recording.audioSrc))
  })

  it('fades the closing chant in only after a silence', () => {
    expect(plan([down, silence(5)]).steps.at(-1)?.audioSrc).toBe('/audio/outro-fade-in.mp3')
    expect(plan([silence(5), down]).steps.at(-1)?.audioSrc).toBe('/audio/outro.mp3')
  })

  it('leaves the gong out when skipped, and adds nothing else between parts', () => {
    const { steps, totalSeconds } = plan([silence(10), down], false)
    expect(steps.map(step => step.id)).toEqual(['part_1', 'part_2', 'closing'])
    expect(totalSeconds).toBeCloseTo(600 + audioCatalog.bodyScanFirst20.durationSeconds + audioCatalog.closing.durationSeconds, 6)
  })

  it('offers nothing to start, and nothing to correct, when empty', () => {
    expect(built([])).toEqual({ ok: false })
  })

  it('allows a whole session of 180 minutes, not 181', () => {
    expect(formatDuration(plan([silence(177)]).totalSeconds)).toBe('180 min')
    const result = built([silence(178)])
    expect(result).toMatchObject({ ok: false, message: TOO_LONG_MESSAGE })
    expect(!result.ok && result.totalSeconds && formatDuration(result.totalSeconds)).toBe('181 min')
    expect(built([silence(178)], false).ok).toBe(true)
    expect(TOO_LONG_MESSAGE).toBe('Your session is longer than 180 minutes. Remove a part or shorten a silence.')
    expect(MAX_PARTS).toBe(12)
  })

  it('marks the parts done, current and upcoming as the session moves on', () => {
    const started = plan(EXAMPLE)
    const states = (stepId: string) => outlineProgress(started, stepId).map(part => part.state)
    expect(states('gong')).toEqual(['upcoming', 'upcoming', 'upcoming', 'upcoming'])
    expect(states('part_2')).toEqual(['done', 'current', 'upcoming', 'upcoming'])
    expect(states('closing')).toEqual(['done', 'done', 'done', 'done'])
    expect(outlineProgress(started, 'part_1')[0]).toEqual({ label: 'Silent practice', seconds: 600, state: 'current' })
  })
})
