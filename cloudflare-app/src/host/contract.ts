import type { Theme } from '../lib/preferences'
import type { SessionPlan } from '../lib/sessionPlan'
import type { AudioProgress, SessionStatus } from '../types'

/** Version 1 crosses WKWebView as plain data. Only the page attaches a recovery callback. */
export interface SessionSnapshot {
  seq: number
  status: SessionStatus
  stepIndex: number | null
  stepId: string | null
  timeRemaining: number
  progress: Omit<AudioProgress, 'recovery'> & { recovery: NonNullable<AudioProgress['recovery']>['kind'] | null }
  errorMessage: string | null
}

export type FocusOutcome =
  | 'waiting' | 'on' | 'kept' | 'off' | 'cancelled' | 'error' | 'unexpected' | 'mismatch' | 'noAnswer'
  | 'unavailable' | 'rehearsal' | 'inactive' | 'expired' | 'unowned' | 'busy'

export interface FocusState {
  enabled: boolean
  shortcutName: string
  lastOutcome: FocusOutcome | null
  lastError: string | null
  checkedAt: string | null
}

/** Injected before page scripts, including on a reload while the native player continues. */
export interface NativeBoot {
  contract: 1
  platform: 'ios'
  preferences: string | null
  session: { plan: SessionPlan; snapshot: SessionSnapshot } | null
  focus: FocusState
}

export type NativeRequest =
  | { type: 'session.start'; plan: SessionPlan }
  | { type: 'session.skip' }
  | { type: 'session.stop' }
  | { type: 'session.recover' }
  | { type: 'preferences.save'; value: string }
  | { type: 'appearance.set'; theme: Theme }
  | { type: 'focus.setEnabled'; enabled: boolean }
  | { type: 'focus.test'; action: 'on' | 'off' }
  | { type: 'focus.openShortcuts' }

export type NativeEvent =
  | { type: 'session.state'; snapshot: SessionSnapshot }
  | { type: 'focus.state'; focus: FocusState }

export interface NativeHandler {
  postMessage(request: NativeRequest): Promise<null>
}

declare global {
  interface Window {
    __DV_NATIVE__?: NativeBoot
    webkit?: { messageHandlers?: { dailyVipassana?: NativeHandler } }
    __dvNativeReceive?: (event: NativeEvent) => void
  }
}
