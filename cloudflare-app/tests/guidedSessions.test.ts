import { describe, expect, it } from 'vitest'
import { bodyScanSession, GUIDED_SESSIONS, originalSitting, selectedGuidedSession } from '../src/lib/guidedSessions'
import type { GuidedSession, GuidedSessionId } from '../src/lib/guidedSessions'
import { defaultPreferences } from '../src/lib/preferences'
import { buildSessionPlan } from '../src/lib/sessionPlan'
import type { SessionPlan } from '../src/lib/sessionPlan'
import { formatCountdown, formatDuration, roundDurations } from '../src/lib/time'
import { CUSTOM_FLOW } from '../src/phases/registry'

const madeUp = (name: string, durationSeconds: number) => ({ audioSrc: `/made-up/${name}.mp3`, durationSeconds, sha256: '0'.repeat(64) })
const madeUpScans = (scanSeconds: number, settleSeconds = 120) => bodyScanSession({
  id: 'three-body-scans', name: 'Made up', summary: 'Made up.', settle: madeUp('settle', settleSeconds),
  scanFirst: madeUp('scan-first', scanSeconds), scanAgain: madeUp('scan-again', scanSeconds), scans: 3, silenceSeconds: 480,
})

function guidedPlan(guidedSession: GuidedSessionId, { enableGong = true, sessions = GUIDED_SESSIONS }: {
  enableGong?: boolean; sessions?: readonly GuidedSession[]
} = {}): SessionPlan {
  const result = buildSessionPlan({ ...defaultPreferences(), mode: 'guided', guidedSession, enableGong }, sessions)
  if (!result.ok) throw new Error(result.message)
  return result.plan
}

function shown(plan: SessionPlan) {
  const rows = roundDurations(plan.steps.map(step => step.durationSeconds))
  return {
    rows: plan.steps.map((step, index) => `${step.label} ${formatCountdown(rows[index])}`),
    total: formatCountdown(plan.totalSeconds),
    start: formatDuration(plan.totalSeconds),
  }
}

describe('guided sessions', () => {
  it('lists the body scans first and starts on three scans', () => {
    expect(GUIDED_SESSIONS.map(session => session.name)).toEqual([
      'Vipassana · 3 body scans · 60 min', 'Vipassana · 2 slow body scans · 60 min',
    ])
    expect(defaultPreferences().guidedSession).toBe('three-body-scans')
    expect(selectedGuidedSession(defaultPreferences()).summary).toBe('Three guided scans, with silence after each.')
  })

  it.each([
    {
      id: 'three-body-scans' as const,
      rows: ['Opening gong 01:01', 'Settling on the breath 02:00', 'Body scan 1 of 3 10:00', 'Silent practice 08:00',
        'Body scan 2 of 3 10:00', 'Silent practice 08:00', 'Body scan 3 of 3 10:00', 'Silent practice 09:27', 'Closing chant 01:32'],
      sources: ['/audio/gong.mp3', '/audio/body-scan/settle.mp3', '/audio/body-scan/scan-first-10min.mp3', undefined,
        '/audio/body-scan/scan-again-10min.mp3', undefined, '/audio/body-scan/scan-again-10min.mp3', undefined, '/audio/outro-fade-in.mp3'],
    },
    {
      id: 'two-slow-body-scans' as const,
      rows: ['Opening gong 01:01', 'Settling on the breath 02:00', 'Body scan 1 of 2 15:00', 'Silent practice 12:00',
        'Body scan 2 of 2 15:00', 'Silent practice 13:27', 'Closing chant 01:32'],
      sources: ['/audio/gong.mp3', '/audio/body-scan/settle.mp3', '/audio/body-scan/scan-first-15min.mp3', undefined,
        '/audio/body-scan/scan-again-15min.mp3', undefined, '/audio/outro-fade-in.mp3'],
    },
  ])('$id plays its parts in order and lasts 60:00', ({ id, rows, sources }) => {
    const plan = guidedPlan(id)
    expect(plan.totalSeconds).toBe(3600)
    expect(shown(plan)).toEqual({ rows, total: '60:00', start: '60 min' })
    expect(plan.steps.map(step => step.audioSrc)).toEqual(sources)
  })

  it.each(['three-body-scans', 'two-slow-body-scans'] as const)('%s adds no player fade to the scans, whose recordings carry their own', id => {
    const scans = guidedPlan(id).steps.filter(step => step.id.startsWith('scan_'))
    expect(scans.length).toBeGreaterThan(1)
    for (const step of scans) expect(step.fadeInSeconds).toBeUndefined()
  })

  it.each(['three-body-scans', 'two-slow-body-scans'] as const)('%s lasts 59:00 with the gong skipped', id => {
    const plan = guidedPlan(id, { enableGong: false })
    expect(plan.steps[0].label).toBe('Settling on the breath')
    expect(plan.totalSeconds).toBe(3540)
    expect(shown(plan)).toMatchObject({ total: '59:00', start: '59 min' })
  })

  it('still lasts 60:00 when the parts run slightly long', () => {
    const plan = guidedPlan('three-body-scans', { sessions: [madeUpScans(600.05, 120.02)] })
    expect(plan.totalSeconds).toBe(3600)
    expect(shown(plan)).toMatchObject({ total: '60:00', start: '60 min' })
  })

  it('refuses parts that do not fit in the hour', () => {
    const result = buildSessionPlan({ ...defaultPreferences(), mode: 'guided', guidedSession: 'three-body-scans' }, [madeUpScans(1200)])
    expect(result.ok).toBe(false)
  })

  it('gives every step of every flow its own id', () => {
    const flows = [CUSTOM_FLOW, ...GUIDED_SESSIONS.map(session => session.flow), madeUpScans(600).flow,
      originalSitting(madeUp('sitting', 3600)).flow]
    for (const flow of flows) expect(new Set(flow.map(step => step.id)).size).toBe(flow.length)
  })

  it('falls back to the first entry when the saved one is not offered', () => {
    const offered = GUIDED_SESSIONS.filter(session => session.id !== 'two-slow-body-scans')
    expect(selectedGuidedSession({ guidedSession: 'two-slow-body-scans' }, offered).id).toBe(offered[0].id)
    expect(guidedPlan('two-slow-body-scans', { sessions: offered }).steps.map(step => step.id))
      .toEqual(offered[0].flow.map(step => step.id))
  })

  it('names the original sitting by the length Start shows with the gong', () => {
    const entry = originalSitting(madeUp('sitting', 3550.2))
    expect(entry.name).toBe('Vipassana · original sitting · 61 min')
    const plan = guidedPlan('original-sitting', { sessions: [entry] })
    expect(plan.steps.map(step => step.label)).toEqual(['Opening gong', 'Guided sitting'])
    expect(plan.steps[1].audioSrc).toBe('/made-up/sitting.mp3')
    expect(shown(plan).start).toBe('61 min')
    expect(shown(guidedPlan('original-sitting', { sessions: [entry], enableGong: false })).start).toBe('60 min')
  })
})
