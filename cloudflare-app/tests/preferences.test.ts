import { describe, expect, it } from 'vitest'
import { defaultPreferences, preferencesCookie, readPreferences, PREFERENCES_COOKIE } from '../src/lib/preferences'
import { buildSessionPlan } from '../src/lib/sessionPlan'

describe('browser preferences', () => {
  it('round trips every saved choice in one cookie', () => {
    const saved = { ...defaultPreferences('light'), totalMinutes: 45, enableMetta: true,
      hideStartReminder: true, enableGong: false, enableInstructions: false,
      customInstructionType: 'anapana' as const, introDuration: 'none' as const, guidedSession: 'build-your-own' as const,
      builtSession: [{ kind: 'silence' as const, minutes: 10 }, { kind: 'scan-down' as const }, { kind: 'silence' as const, minutes: 180 },
        { kind: 'scan-up' as const }] }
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
      { kind: 'silence', minutes: 1 }, { kind: 'scan-down', minutes: 5 },
    ])).toEqual([{ kind: 'scan-up' }, { kind: 'silence', minutes: 180 }, { kind: 'silence', minutes: 1 }, { kind: 'scan-down' }])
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
      guidedSession: 'anapana-60',
    }))
    expect(readPreferences(cookie)).toEqual({ ...defaultPreferences(), enableGong: false })
  })
})
