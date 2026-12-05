import { describe, expect, it } from 'vitest'
import { bodyScanSession, builtSessionFlow, GUIDED_SESSIONS, selectedGuidedSession, THREE_BODY_SCANS } from '../src/lib/guidedSessions'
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
  it('lists two slow scans first, then the original sitting, then Build your own, and starts on two slow scans', () => {
    expect(GUIDED_SESSIONS.map(session => session.name)).toEqual([
      'Vipassana · 2 slow body scans · 60 min', 'Vipassana · original sitting · 57 min', 'Build your own',
    ])
    expect(defaultPreferences().guidedSession).toBe('two-slow-body-scans')
    expect(selectedGuidedSession(defaultPreferences())).toMatchObject({ summary: 'Two slow guided scans, with silence after each.' })
  })

  it('keeps three body scans out of the menu', () => {
    expect(GUIDED_SESSIONS.map(session => session.id)).not.toContain('three-body-scans')
    expect(selectedGuidedSession({ guidedSession: 'three-body-scans' }).id).toBe('two-slow-body-scans')
  })

  it.each([
    {
      id: 'three-body-scans' as const, sessions: [THREE_BODY_SCANS],
      rows: ['Opening gong 01:01', 'Settling on the breath 02:00', 'Body scan 1 of 3 10:00', 'Silent practice 08:00',
        'Body scan 2 of 3 10:00', 'Silent practice 08:00', 'Body scan 3 of 3 10:00', 'Silent practice 09:27', 'Closing chant 01:32'],
      sources: ['/audio/gong.mp3', '/audio/body-scan/settle.mp3', '/audio/body-scan/scan-first-10min.mp3', undefined,
        '/audio/body-scan/scan-again-10min.mp3', undefined, '/audio/body-scan/scan-again-10min.mp3', undefined, '/audio/outro-fade-in.mp3'],
    },
    {
      id: 'two-slow-body-scans' as const, sessions: GUIDED_SESSIONS,
      rows: ['Opening gong 01:01', 'Settling on the breath 02:00', 'Body scan 1 of 2 20:00', 'Silent practice 07:00',
        'Body scan 2 of 2 20:00', 'Silent practice 08:27', 'Closing chant 01:32'],
      sources: ['/audio/gong.mp3', '/audio/body-scan/settle.mp3', '/audio/body-scan/scan-first-20min.mp3', undefined,
        '/audio/body-scan/scan-again-20min.mp3', undefined, '/audio/outro-fade-in.mp3'],
    },
  ])('$id plays its parts in order and lasts 60:00', ({ id, sessions, rows, sources }) => {
    const plan = guidedPlan(id, { sessions })
    expect(plan.totalSeconds).toBe(3600)
    expect(shown(plan)).toEqual({ rows, total: '60:00', start: '60 min' })
    expect(plan.steps.map(step => step.audioSrc)).toEqual(sources)
  })

  const bodyScanHours = [
    { id: 'three-body-scans' as const, sessions: [THREE_BODY_SCANS] },
    { id: 'two-slow-body-scans' as const, sessions: GUIDED_SESSIONS },
  ]

  it.each(bodyScanHours)('$id adds no player fade to the scans, whose recordings carry their own', ({ id, sessions }) => {
    const scans = guidedPlan(id, { sessions }).steps.filter(step => step.id.startsWith('scan_'))
    expect(scans.length).toBeGreaterThan(1)
    for (const step of scans) expect(step.fadeInSeconds).toBeUndefined()
  })

  it.each(bodyScanHours)('$id lasts 59:00 with the gong skipped', ({ id, sessions }) => {
    const plan = guidedPlan(id, { enableGong: false, sessions })
    expect(plan.steps[0].label).toBe('Settling on the breath')
    expect(plan.totalSeconds).toBe(3540)
    expect(shown(plan)).toMatchObject({ total: '59:00', start: '59 min' })
  })

  it('two slow scans sit 7:00 after the first scan and fill the hour after the second', () => {
    const silences = guidedPlan('two-slow-body-scans').steps.filter(step => step.type === 'timer')
    expect(silences[0].durationSeconds).toBe(420)
    expect(silences[1].durationSeconds).toBeCloseTo(507.1, 1)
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
    const flows = [CUSTOM_FLOW, THREE_BODY_SCANS.flow, ...GUIDED_SESSIONS.flatMap(session => 'flow' in session ? [session.flow] : []),
      madeUpScans(600).flow, builtSessionFlow([{ kind: 'silence', minutes: 5 },
        { kind: 'scan-down', minutes: 20 }, { kind: 'scan-down', minutes: 10 }, { kind: 'scan-up', minutes: 10 }],
      { enableOpeningPrayer: true, enableClosingPrayer: true })]
    for (const flow of flows) expect(new Set(flow.map(step => step.id)).size).toBe(flow.length)
  })

  it('falls back to the first entry when the saved one is not offered', () => {
    const offered = [THREE_BODY_SCANS, ...GUIDED_SESSIONS.filter(session => session.id !== 'two-slow-body-scans')]
    expect(selectedGuidedSession({ guidedSession: 'two-slow-body-scans' }, offered).id).toBe('three-body-scans')
    expect(guidedPlan('two-slow-body-scans', { sessions: offered }).steps.map(step => step.id))
      .toEqual(THREE_BODY_SCANS.flow.map(step => step.id))
  })

  it('plays the whole original sitting after the gong, named by the recording alone', () => {
    const plan = guidedPlan('original-sitting')
    expect(plan.steps.map(step => step.audioSrc)).toEqual(['/audio/gong.mp3', '/audio/guided/vipassana-iphone-sitting.mp3'])
    expect(shown(plan)).toEqual({ rows: ['Opening gong 01:01', 'Guided sitting 56:59'], total: '58:00', start: '58 min' })
    expect(shown(guidedPlan('original-sitting', { enableGong: false }))).toMatchObject({ total: '57:00', start: '57 min' })
  })
})
