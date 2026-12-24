import type { NativeBoot, NativeHandler, NativeRequest } from './contract'

/**
 * The page owns one event sink for its lifetime. Keep the latest snapshot even
 * between React subscriptions so a push during mount or remount cannot be lost.
 */
function connect(boot: NativeBoot, handler: NativeHandler) {
  document.documentElement.dataset.host = 'ios'
  let snapshot = boot.session?.snapshot
  let focus = boot.focus
  const listeners = new Set<() => void>()
  window.__dvNativeReceive = event => {
    if (event.type === 'session.state') {
      // Keep idle's sequence too. A delayed push must never reopen a stopped session.
      if (snapshot && event.snapshot.seq <= snapshot.seq) return
      snapshot = event.snapshot
    } else if (event.type === 'focus.state') {
      focus = event.focus
    } else return
    for (const notify of listeners) notify()
  }

  return {
    boot,
    getSnapshot: () => snapshot,
    getFocus: () => focus,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
    async post(request: NativeRequest) {
      // Some planner steps have explicit undefined options. Strip only what
      // JSON omits so WebKit sees exactly the object the Swift fixtures decode.
      if (request.type === 'session.start') {
        return handler.postMessage({ type: request.type, plan: JSON.parse(JSON.stringify(request.plan)) })
      }
      return handler.postMessage(request)
    },
  }
}

// Either marker alone can occur outside the app. Never switch engines mid-session.
const boot = window.__DV_NATIVE__
const handler = window.webkit?.messageHandlers?.dailyVipassana
export const native = boot && handler ? connect(boot, handler) : null

/** These commands have no UI result in the reply. Only a push changes playback state. */
export function send(request: Exclude<NativeRequest, { type: 'session.start' }>) {
  native?.post(request).catch(error => console.warn(`[Bridge] ${request.type} failed`, error))
}
