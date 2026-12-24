import { native } from '../host/bridge'
import { useNativeSessionEngine } from '../host/useNativeSessionEngine'

// Select once, before mounting. Even importing browser media creates a silent
// WAV URL, so leave that dependency tree unloaded in the native shell.
export const useSessionEngine = native
  ? useNativeSessionEngine
  : (await import('../host/useBrowserSessionEngine')).useBrowserSessionEngine
