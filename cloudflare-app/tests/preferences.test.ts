import { describe, expect, it } from 'vitest'
import { defaultPreferences, preferencesCookie, readPreferences, PREFERENCES_COOKIE } from '../src/lib/preferences'
import { buildSessionPlan } from '../src/lib/sessionPlan'
import { formatCountdown } from '../src/lib/time'

describe('browser preferences', () => {
  it('round trips every saved choice in one cookie', () => {
    const saved = { ...defaultPreferences('light'), totalMinutes: 45, enableMetta: true,
      hideStartReminder: true, enableGong: false, enableInstructions: false,
      customInstructionType: 'anapana' as const, introDuration: 'none' as const, guidedSession: 'build-your-own' as const,
      builtSession: [{ kind: 'silence' as const, minutes: 10 }, { kind: 'scan-down' as const, minutes: 10 as const },
        { kind: 'silence' as const, minutes: 180 }, { kind: 'scan-up' as const, minutes: 20 as const }],
      enableOpeningPrayer: true, enableClosingPrayer: true }
    const cookie = preferencesCookie(saved, true)
    expect(readPreferences('other=1; ' + cookie)).toEqual(saved)
    expect(cookie).toContain('SameSite=Lax; Secure')
    expect(cookie).toContain('Max-Age=31536000')
    expect(cookie.length).toBeLessThan(4096)
    expect(preferencesCookie(saved, false)).not.toContain('Secure')
  })
  it.each([true, false])('preserves legacy Play/Skip: %s', enableInstructions => {
    const cookie = PREFERENCES_COOKIE + '=' + encodeURIComponent(JSON.stringify({ version: 1, enableInstructions }))
    expect(readPreferences(cookie)).toEqual({ ...defaultPreferences(), enableInstructions, customInstructionType: 'vipassana' })
  })
  it('recovers an unknown custom recording without resetting other choices', () => {
    const cookie = PREFERENCES_COOKIE + '=' + encodeURIComponent(JSON.stringify({
      version: 1, customInstructionType: 'unknown', enableInstructions: false, guidedSession: 'original-sitting',
    }))
    expect(readPreferences(cookie)).toEqual({
      ...defaultPreferences(), customInstructionType: 'vipassana', enableInstructions: false, guidedSession: 'original-sitting',
    })
  })
  const beforeDropdown = { version: 1, mode: 'guided', totalMinutes: 60, enableGong: false, enableInstructions: true,
    customInstructionType: 'vipassana', enableMetta: false, introDuration: 'default', outroDuration: 'default',
    instructionType: 'long', theme: 'dark', hideStartReminder: false }
  it.each([{}, { guidedSession: 'full-sitting' }, { guidedSession: 'three-body-scans' }])('moves an older guided cookie to two slow body scans: %o', extra => {
    const cookie = PREFERENCES_COOKIE + '=' + encodeURIComponent(JSON.stringify({ ...beforeDropdown, ...extra }))
    const preferences = readPreferences(cookie)
    expect(preferences).toEqual({ ...defaultPreferences(), mode: 'guided', enableGong: false, guidedSession: 'two-slow-body-scans', builtSession: [] })
    expect(buildSessionPlan(preferences).ok).toBe(true)
  })
  const withParts = (builtSession: unknown) =>
    readPreferences(PREFERENCES_COOKIE + '=' + encodeURIComponent(JSON.stringify({ version: 1, builtSession }))).builtSession
  it('keeps only the valid parts of a saved session', () => {
    expect(withParts([
      { kind: 'silence', minutes: 0 }, { kind: 'silence', minutes: 181 }, { kind: 'silence', minutes: 10.5 }, { kind: 'silence', minutes: '10' },
      { kind: 'silence' }, { kind: 'scan-sideways' }, null, 'scan-up', [], { kind: 'scan-up' }, { kind: 'silence', minutes: 180 },
      { kind: 'silence', minutes: 1 }, { kind: 'scan-down', minutes: 5 }, { kind: 'scan-down', minutes: 15 },
      { kind: 'scan-up', minutes: '10' }, { kind: 'scan-up', minutes: null }, { kind: 'scan-down', minutes: 10 },
    ])).toEqual([{ kind: 'scan-up', minutes: 20 }, { kind: 'silence', minutes: 180 }, { kind: 'silence', minutes: 1 },
      { kind: 'scan-down', minutes: 10 }])
  })
  it('reads a session saved before scan lengths and prayers as 20-minute scans with no prayers, playing as before', () => {
    const preferences = readPreferences(PREFERENCES_COOKIE + '=' + encodeURIComponent(JSON.stringify({
      version: 1, mode: 'guided', guidedSession: 'build-your-own',
      builtSession: [{ kind: 'silence', minutes: 10 }, { kind: 'scan-down' }, { kind: 'silence', minutes: 5 }, { kind: 'scan-up' }],
    })))
    expect(preferences).toMatchObject({ enableOpeningPrayer: false, enableClosingPrayer: false, builtSession: [
      { kind: 'silence', minutes: 10 }, { kind: 'scan-down', minutes: 20 }, { kind: 'silence', minutes: 5 }, { kind: 'scan-up', minutes: 20 }] })
    const result = buildSessionPlan(preferences)
    expect(result.ok && result.plan.steps.map(step => step.id)).toEqual(['gong', 'part_1', 'part_2', 'part_3', 'part_4', 'closing'])
    expect(result.ok && formatCountdown(result.plan.totalSeconds)).toBe('57:33')
  })
  it('saves and reads back Anapana parts, and drops any other length', () => {
    const anapana = { kind: 'anapana' as const, minutes: 10 as const }
    const builtSession = [anapana, { kind: 'silence' as const, minutes: 10 }, anapana]
    expect(readPreferences(preferencesCookie({ ...defaultPreferences(), builtSession }, true)).builtSession).toEqual(builtSession)
    expect(withParts([{ kind: 'anapana' }, { kind: 'anapana', minutes: '10' }, { kind: 'anapana', minutes: 20 },
      { kind: 'anapana', minutes: null }, { kind: 'scan-up' }, anapana])).toEqual([{ kind: 'scan-up', minutes: 20 }, anapana])
    // Browsers drop a cookie over 4,096 bytes, so the largest session must still be saved whole.
    expect(preferencesCookie({ ...defaultPreferences(), builtSession: Array(12).fill(anapana) }, true).length).toBeLessThan(4096)
  })
  it('keeps at most 12 parts', () => {
    const parts = Array.from({ length: 14 }, (_, index) => ({ kind: 'silence', minutes: index + 1 }))
    expect(withParts([{ kind: 'bogus' }, ...parts])).toEqual(parts.slice(0, 12))
  })
  it.each([undefined, null, 'silence', { kind: 'silence', minutes: 10 }])('reads a missing or malformed session as empty: %o', builtSession => {
    expect(withParts(builtSession)).toEqual([])
  })
  it.each(['', PREFERENCES_COOKIE + '=%', PREFERENCES_COOKIE + '=null',
    PREFERENCES_COOKIE + '=' + encodeURIComponent(JSON.stringify({ version: 2, hideStartReminder: true }))])('recovers from missing/corrupt/future preferences', cookie => {
    expect(readPreferences(cookie, 'light')).toEqual(defaultPreferences('light'))
  })
  it('validates fields individually and never trusts truthy consent', () => {
    const cookie = PREFERENCES_COOKIE + '=' + encodeURIComponent(JSON.stringify({
      version: 1, totalMinutes: -5, theme: 'pink', hideStartReminder: 'true', enableGong: false, introDuration: '2min',
      guidedSession: 'anapana-60', enableOpeningPrayer: 'true', enableClosingPrayer: 1,
    }))
    expect(readPreferences(cookie)).toEqual({ ...defaultPreferences(), enableGong: false })
  })
})
