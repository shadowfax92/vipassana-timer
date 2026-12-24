import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { audioCatalog } from '../src/audioCatalog'
import { MAX_PARTS, PART_LABELS, resolveParts } from '../src/lib/guidedSessions'
import type { SessionPart } from '../src/lib/guidedSessions'
import { defaultPreferences } from '../src/lib/preferences'
import type { Preferences } from '../src/lib/preferences'
import { buildSessionPlan, outlineProgress, TOO_LONG_MESSAGE } from '../src/lib/sessionPlan'
import type { SessionPlan } from '../src/lib/sessionPlan'
import { formatCountdown, formatDuration, roundDurations } from '../src/lib/time'

const silence = (minutes: number): SessionPart => ({ kind: 'silence', minutes })
const down: SessionPart = { kind: 'scan-down', minutes: 20 }
const up: SessionPart = { kind: 'scan-up', minutes: 20 }
const down10: SessionPart = { kind: 'scan-down', minutes: 10 }
const up10: SessionPart = { kind: 'scan-up', minutes: 10 }
const anapana: SessionPart = { kind: 'anapana', minutes: 10 }
const EXAMPLE = [silence(10), down, silence(10), up]
const OWNER = [silence(10), down, silence(5), up]

const built = (builtSession: SessionPart[], patch: Partial<Preferences> = {}) =>
  buildSessionPlan({ ...defaultPreferences(), mode: 'guided', guidedSession: 'build-your-own', builtSession, ...patch })

function plan(parts: SessionPart[], patch: Partial<Preferences> = {}): SessionPlan {
  const result = built(parts, patch)
  if (!result.ok) throw new Error(result.message)
  return result.plan
}

const scans = (parts: SessionPart[]) => plan(parts).steps.filter(step => step.id.startsWith('part_') && step.type === 'audio')
  .map(step => step.audioSrc)
const rows = ({ steps }: SessionPlan) => {
  const seconds = roundDurations(steps.map(step => step.durationSeconds))
  return steps.map((step, index) => `${step.label} ${formatCountdown(seconds[index])}`)
}
const plays = ({ steps }: SessionPlan) => steps.map(step => [step.label, step.audioSrc].filter(Boolean).join(' '))
const GONG = 'Opening gong /audio/gong.mp3'
const OPENING = 'Opening prayer /audio/chanting/opening-prayer.mp3'
const OWNER_PARTS = ['Silent practice', 'Body scan · head to feet /audio/body-scan/scan-first-20min.mp3', 'Silent practice',
  'Body scan · feet to head /audio/body-scan/scan-up-20min-v2.mp3']
const CLOSING = 'Closing prayer /audio/chanting/closing-prayer.mp3'
const CHANT = 'Closing chant /audio/outro.mp3'

describe('built sessions', () => {
  it('plays the gong, each part in order and the closing chant, under the same names everywhere', () => {
    const { steps, totalSeconds, outline } = plan(EXAMPLE)
    expect(steps.map(step => step.label)).toEqual(['Opening gong', 'Silent practice', 'Body scan · head to feet',
      'Silent practice', 'Body scan · feet to head', 'Closing chant'])
    expect(steps.map(step => step.audioSrc)).toEqual(['/audio/gong.mp3', undefined, '/audio/body-scan/scan-first-20min.mp3',
      undefined, '/audio/body-scan/scan-up-20min-v2.mp3', '/audio/outro.mp3'])
    expect(steps.map(step => step.durationSeconds)).toEqual([audioCatalog.gong.durationSeconds, 600,
      audioCatalog.bodyScanFirst20.durationSeconds, 600, audioCatalog.bodyScanUp20.durationSeconds, audioCatalog.closing.durationSeconds])
    expect(totalSeconds).toBeCloseTo(steps.reduce((sum, step) => sum + step.durationSeconds, 0), 6)
    expect(outline?.map(id => steps.find(step => step.id === id)?.label)).toEqual(resolveParts(EXAMPLE).map(part => part.label))
    expect(resolveParts(EXAMPLE).map(part => part.label)).toEqual(EXAMPLE.map(part => PART_LABELS[part.kind]))
  })

  it('shows the parts, total and Start minutes from the recordings', () => {
    const started = plan(EXAMPLE)
    expect(rows(started)).toEqual(['Opening gong 01:01', 'Silent practice 10:00', 'Body scan · head to feet 20:00',
      'Silent practice 10:00', 'Body scan · feet to head 20:00', 'Closing chant 01:32'])
    expect([formatCountdown(started.totalSeconds), formatDuration(started.totalSeconds)]).toEqual(['62:33', '63 min'])
    expect(resolveParts(EXAMPLE).map(part => formatDuration(part.seconds))).toEqual(['10 min', '20 min', '10 min', '20 min'])
  })

  it('plays the first head-to-feet recording once, then the again recording', () => {
    expect(scans([up, down, silence(5), down, up, down])).toEqual([audioCatalog.bodyScanUp20, audioCatalog.bodyScanFirst20,
      audioCatalog.bodyScanAgain20, audioCatalog.bodyScanUp20, audioCatalog.bodyScanAgain20].map(recording => recording.audioSrc))
  })

  it('plays the 10-minute recordings for 10-minute scans, first or again after a head-to-feet scan of either length', () => {
    expect(scans([up10, down10, silence(5), down10, up, down])).toEqual(['/audio/body-scan/scan-up-10min.mp3',
      '/audio/body-scan/scan-down-first-10min.mp3', '/audio/body-scan/scan-down-again-10min.mp3',
      '/audio/body-scan/scan-up-20min-v2.mp3', '/audio/body-scan/scan-again-20min.mp3'])
    expect(scans([down, down10])).toEqual(['/audio/body-scan/scan-first-20min.mp3', '/audio/body-scan/scan-down-again-10min.mp3'])
    expect(resolveParts([down10, down10, up10]).map(part => formatDuration(part.seconds))).toEqual(['10 min', '10 min', '10 min'])
    expect(rows(plan([down10, up10])).slice(1, -1)).toEqual(['Body scan · head to feet 10:00', 'Body scan · feet to head 10:00'])
  })

  it.each([
    { enableOpeningPrayer: false, enableClosingPrayer: false, played: [GONG, ...OWNER_PARTS, CHANT], total: '57:33', start: '58 min' },
    { enableOpeningPrayer: true, enableClosingPrayer: false, played: [GONG, OPENING, ...OWNER_PARTS, CHANT], total: '60:31', start: '61 min' },
    { enableOpeningPrayer: false, enableClosingPrayer: true, played: [GONG, ...OWNER_PARTS, CLOSING, CHANT], total: '60:23', start: '61 min' },
    { enableOpeningPrayer: true, enableClosingPrayer: true, played: [GONG, OPENING, ...OWNER_PARTS, CLOSING, CHANT], total: '63:20', start: '64 min' },
  ])('opening prayer $enableOpeningPrayer, closing prayer $enableClosingPrayer: $total', ({ played, total, start, ...prayers }) => {
    const started = plan(OWNER, prayers)
    expect(plays(started)).toEqual(played)
    expect([formatCountdown(started.totalSeconds), formatDuration(started.totalSeconds)]).toEqual([total, start])
    expect(started.outline).toEqual(['part_1', 'part_2', 'part_3', 'part_4'])
  })

  it('shows each prayer as its own step, outside the numbered parts', () => {
    const started = plan(OWNER, { enableOpeningPrayer: true, enableClosingPrayer: true })
    expect(started.steps.map(step => step.id)).toEqual(['gong', 'opening_prayer', 'part_1', 'part_2', 'part_3', 'part_4',
      'closing_prayer', 'closing'])
    expect(rows(started)).toEqual(['Opening gong 01:01', 'Opening prayer 02:57', 'Silent practice 10:00',
      'Body scan · head to feet 20:00', 'Silent practice 05:00', 'Body scan · feet to head 20:00', 'Closing prayer 02:50', 'Closing chant 01:32'])
    expect(outlineProgress(started, 'opening_prayer').map(part => part.state)).toEqual(['upcoming', 'upcoming', 'upcoming', 'upcoming'])
    expect(outlineProgress(started, 'closing_prayer').map(part => part.state)).toEqual(['done', 'done', 'done', 'done'])
  })

  it('fades the closing prayer in after a silence, plays it plain after a scan, and the chant after it plain', () => {
    const afterSilence = plan([down, silence(5)], { enableClosingPrayer: true }).steps.slice(-2)
    expect(afterSilence.map(step => [step.audioSrc, step.durationSeconds])).toEqual([
      ['/audio/chanting/closing-prayer-fade-in.mp3', audioCatalog.closingPrayerFadeIn.durationSeconds],
      ['/audio/outro.mp3', audioCatalog.closing.durationSeconds]])
    const afterScan = plan([silence(5), up10], { enableClosingPrayer: true }).steps.slice(-2)
    expect(afterScan.map(step => [step.audioSrc, step.durationSeconds])).toEqual([
      ['/audio/chanting/closing-prayer.mp3', audioCatalog.closingPrayer.durationSeconds],
      ['/audio/outro.mp3', audioCatalog.closing.durationSeconds]])
  })

  it('fades the closing chant in only after a silence', () => {
    expect(plan([down, silence(5)]).steps.at(-1)?.audioSrc).toBe('/audio/outro-fade-in.mp3')
    expect(plan([silence(5), down]).steps.at(-1)?.audioSrc).toBe('/audio/outro.mp3')
  })

  it('plays Anapana as one 10-minute recording, in order with the other parts', () => {
    const parts = [anapana, silence(10), down10, up10]
    const started = plan(parts)
    expect(plays(started)).toEqual([GONG, 'Anapana instructions /audio/anapana-instructions-10min.mp3', 'Silent practice',
      'Body scan · head to feet /audio/body-scan/scan-down-first-10min.mp3',
      'Body scan · feet to head /audio/body-scan/scan-up-10min.mp3', CHANT])
    expect(rows(started)).toEqual(['Opening gong 01:01', 'Anapana instructions 10:00', 'Silent practice 10:00',
      'Body scan · head to feet 10:00', 'Body scan · feet to head 10:00', 'Closing chant 01:32'])
    expect([formatCountdown(started.totalSeconds), formatDuration(started.totalSeconds)]).toEqual(['42:33', '43 min'])
    expect(resolveParts(parts).map(part => formatDuration(part.seconds))).toEqual(['10 min', '10 min', '10 min', '10 min'])
    expect(outlineProgress(started, 'part_2')).toEqual([
      { label: 'Anapana instructions', seconds: 600, state: 'done' }, { label: 'Silent practice', seconds: 600, state: 'current' },
      expect.objectContaining({ label: 'Body scan · head to feet', state: 'upcoming' }),
      expect.objectContaining({ label: 'Body scan · feet to head', state: 'upcoming' })])
    expect(plays(plan([up10, anapana])).slice(1, -1)).toEqual(['Body scan · feet to head /audio/body-scan/scan-up-10min.mp3',
      'Anapana instructions /audio/anapana-instructions-10min.mp3'])
  })

  it('does not count Anapana as an earlier head-to-feet scan', () => {
    expect(scans([anapana, down, anapana, down])).toEqual(['/audio/anapana-instructions-10min.mp3', '/audio/body-scan/scan-first-20min.mp3',
      '/audio/anapana-instructions-10min.mp3', '/audio/body-scan/scan-again-20min.mp3'])
  })

  it('fades in only the first closing voice after Anapana, whose last minutes are silent', () => {
    const ending = (parts: SessionPart[], enableClosingPrayer: boolean) => plan(parts, { enableClosingPrayer }).steps
      .slice(enableClosingPrayer ? -2 : -1).map(step => step.audioSrc)
    expect(ending([down10, anapana], true)).toEqual(['/audio/chanting/closing-prayer-fade-in.mp3', '/audio/outro.mp3'])
    expect(ending([down10, anapana], false)).toEqual(['/audio/outro-fade-in.mp3'])
    expect(ending([anapana, down10], true)).toEqual(['/audio/chanting/closing-prayer.mp3', '/audio/outro.mp3'])
    expect(ending([anapana, down10], false)).toEqual(['/audio/outro.mp3'])
  })

  it('counts the whole 10 minutes of Anapana toward the 180', () => {
    expect(formatDuration(plan([anapana, silence(167)]).totalSeconds)).toBe('180 min')
    expect(built([anapana, silence(168)])).toMatchObject({ ok: false, message: TOO_LONG_MESSAGE })
  })

  // Resume and Retry seek to a saved position. A variable-bitrate MP3 has only a coarse
  // seek table, so the part would end late and disagree with the countdown and total.
  it('ships Anapana as exactly 10 minutes at a constant bitrate', () => {
    expect(audioCatalog.anapanaInstructions10.durationSeconds).toBe(600)
    const header = readFileSync(new URL('../public' + audioCatalog.anapanaInstructions10.audioSrc, import.meta.url))
      .subarray(0, 256).toString('latin1')
    // LAME tags constant-bitrate files "Info" and variable-bitrate files "Xing".
    expect(header).toContain('Info')
    expect(header).not.toContain('Xing')
  })

  it('leaves the gong out when skipped, and adds nothing else between parts', () => {
    const { steps, totalSeconds } = plan([silence(10), down], { enableGong: false })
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
    expect(built([silence(178)], { enableGong: false }).ok).toBe(true)
    expect(TOO_LONG_MESSAGE).toBe('Your session is longer than 180 minutes. Remove a part or shorten a silence.')
    expect(MAX_PARTS).toBe(12)
  })

  it('counts the prayers toward the 180 minutes', () => {
    expect(built([silence(177)]).ok).toBe(true)
    const prayed = built([silence(177)], { enableOpeningPrayer: true, enableClosingPrayer: true })
    expect(prayed).toMatchObject({ ok: false, message: TOO_LONG_MESSAGE })
    expect(!prayed.ok && prayed.totalSeconds && formatDuration(prayed.totalSeconds)).toBe('186 min')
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
