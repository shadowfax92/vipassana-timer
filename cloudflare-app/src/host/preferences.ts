import type { Theme } from '../lib/preferences'
import { native, send } from './bridge'

// The shell stores the cookie string verbatim. Only the shared preferences
// reader interprets it, including on the app origin where cookies do not work.
let saved = native?.boot.preferences ?? ''
export const storage = native ? {
  read: () => saved,
  write(value: string) {
    if (saved === value) return
    saved = value
    send({ type: 'preferences.save', value })
  },
} : {
  read: () => document.cookie,
  write: (value: string) => { document.cookie = value },
}

let lastTheme: Theme | undefined
export function setAppearance(theme: Theme) {
  // React StrictMode replays mount effects. Send one initial theme per page.
  if (!native || lastTheme === theme) return
  lastTheme = theme
  send({ type: 'appearance.set', theme })
}
