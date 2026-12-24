import type { SessionConfig } from '../types'

export type Theme = 'light' | 'dark'
import { ANAPANA_MINUTES, GUIDED_SESSIONS, MAX_PARTS, SCAN_MINUTES } from './guidedSessions'
import type { GuidedSessionId, SessionPart } from './guidedSessions'
import { MAX_MINUTES, MIN_MINUTES } from './sessionPlan'

export const PREFERENCES_COOKIE = 'daily_vipassana_preferences'
/** One versioned record owns setup, theme and reminder consent on this browser. */
export interface Preferences extends Omit<SessionConfig, 'meditationMinutes' | 'introDuration' | 'outroDuration'> {
  totalMinutes: number
  introDuration: 'default' | 'none'
  outroDuration: 'default' | 'none'
  guidedSession: GuidedSessionId
  builtSession: SessionPart[]
  enableOpeningPrayer: boolean
  enableClosingPrayer: boolean
  version: 1
  theme: Theme
  hideStartReminder: boolean
}
export function defaultPreferences(theme: Theme = 'dark'): Preferences {
  return {
    version: 1, mode: 'custom', totalMinutes: 60,
    enableGong: true, enableInstructions: true, enableMetta: false,
    customInstructionType: 'vipassana',
    introDuration: 'default', outroDuration: 'default',
    guidedSession: GUIDED_SESSIONS[0].id, builtSession: [], enableOpeningPrayer: false, enableClosingPrayer: false,
    theme, hideStartReminder: false,
  }
}
/** Cookie contents are untrusted and may outlive the code that wrote them. */
export function readPreferences(cookie: string, theme: Theme = 'dark'): Preferences {
  const defaults = defaultPreferences(theme)
  try {
    const entry = cookie.split(';').map(part => part.trim()).find(part => part.startsWith(PREFERENCES_COOKIE + '='))
    if (!entry) return defaults
    const value: unknown = JSON.parse(decodeURIComponent(entry.slice(PREFERENCES_COOKIE.length + 1)))
    if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1) return defaults
    const record = value as Record<string, unknown>
    return {
      ...defaults,
      mode: record.mode === 'guided' ? 'guided' : defaults.mode,
      totalMinutes: typeof record.totalMinutes === 'number' && Number.isInteger(record.totalMinutes)
        && record.totalMinutes >= MIN_MINUTES && record.totalMinutes <= MAX_MINUTES ? record.totalMinutes : defaults.totalMinutes,
      enableGong: typeof record.enableGong === 'boolean' ? record.enableGong : defaults.enableGong,
      enableInstructions: typeof record.enableInstructions === 'boolean' ? record.enableInstructions : defaults.enableInstructions,
      // Older cookies only stored Play/Skip. Keep that choice and use the
      // existing Vipassana recording when no custom recording was saved.
      customInstructionType: record.customInstructionType === 'anapana' ? 'anapana' : 'vipassana',
      enableMetta: typeof record.enableMetta === 'boolean' ? record.enableMetta : defaults.enableMetta,
      introDuration: record.introDuration === 'none' ? 'none' : 'default',
      outroDuration: record.outroDuration === 'none' ? 'none' : 'default',
      guidedSession: GUIDED_SESSIONS.find(session => session.id === record.guidedSession)?.id ?? defaults.guidedSession,
      builtSession: readParts(record.builtSession),
      enableOpeningPrayer: record.enableOpeningPrayer === true,
      enableClosingPrayer: record.enableClosingPrayer === true,
      theme: record.theme === 'light' || record.theme === 'dark' ? record.theme : theme,
      hideStartReminder: record.hideStartReminder === true,
    }
  } catch { return defaults }
}
/**
 * Every part kind needs a branch here. A kind without one is dropped, so its parts
 * disappear on the next load, and the compiler does not report it.
 */
function readParts(value: unknown): SessionPart[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown): SessionPart[] => {
    if (!entry || typeof entry !== 'object') return []
    const { kind, minutes } = entry as Record<string, unknown>
    if (kind === 'scan-down' || kind === 'scan-up') {
      // Scans saved before they had a length were all 20 minutes.
      const scanMinutes = minutes === undefined ? 20 : SCAN_MINUTES.find(option => option === minutes)
      return scanMinutes ? [{ kind, minutes: scanMinutes }] : []
    }
    if (kind === 'anapana') return minutes === ANAPANA_MINUTES ? [{ kind, minutes }] : []
    if (kind === 'silence' && typeof minutes === 'number' && Number.isInteger(minutes)
      && minutes >= MIN_MINUTES && minutes <= MAX_MINUTES) return [{ kind, minutes }]
    return []
  }).slice(0, MAX_PARTS)
}
export function preferencesCookie(preferences: Preferences, secure: boolean): string {
  return `${PREFERENCES_COOKIE}=${encodeURIComponent(JSON.stringify(preferences))}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? '; Secure' : ''}`
}
