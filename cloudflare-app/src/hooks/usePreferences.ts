import { useEffect, useState } from 'react'
import { storage } from '../host/preferences'
import { defaultPreferences, preferencesCookie, readPreferences } from '../lib/preferences'
import type { Preferences } from '../lib/preferences'

/** React owns committed choices; the host persists them on a best-effort basis. */
export function usePreferences() {
  const [preferences, setPreferences] = useState(() => {
    const theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    try { return readPreferences(storage.read(), theme) } catch { return defaultPreferences(theme) }
  })
  useEffect(() => {
    try { storage.write(preferencesCookie(preferences, location.protocol === 'https:')) }
    catch { /* Blocked storage must not prevent starting a session. */ }
  }, [preferences])
  const updatePreferences = (patch: Partial<Preferences>) => {
    setPreferences(previous => ({ ...previous, ...patch, version: 1 }))
  }
  return { preferences, updatePreferences }
}
