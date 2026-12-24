import { useState, useSyncExternalStore } from 'react'
import type { SessionPlan } from '../lib/sessionPlan'
import { native, send } from './bridge'

/** Native owns playback, including across page reloads. Never advance time or steps locally. */
export function useNativeSessionEngine() {
  const bridge = native!
  const snapshot = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot)
  const [activePlan, setActivePlan] = useState(bridge.boot.session?.plan)
  const [startFailed, setStartFailed] = useState(false)

  async function startSession(plan: SessionPlan) {
    setActivePlan(plan)
    try {
      // The shell pushes active or error before replying. App keeps the Start
      // screen busy until the reply, even if React renders the push first.
      await bridge.post({ type: 'session.start', plan })
    } catch {
      // A rejected message has no player outcome. Never fall back to web audio.
      setStartFailed(true)
    }
  }

  const progress = snapshot?.progress ?? { current: 0, duration: 0, recovery: null }
  const recovery = progress.recovery
  const status = snapshot?.status ?? 'idle'
  return {
    startSession,
    stopSession() {
      setStartFailed(false)
      send({ type: 'session.stop' })
    },
    skip: () => send({ type: 'session.skip' }),
    activePlan,
    status: startFailed && status === 'idle' ? 'error' as const : status,
    currentStep: activePlan?.steps.find(step => step.id === snapshot?.stepId),
    timeRemaining: snapshot?.timeRemaining ?? 0,
    progress: {
      ...progress,
      recovery: recovery && { kind: recovery, run: () => send({ type: 'session.recover' }) },
    },
    errorMessage: snapshot?.errorMessage ?? null,
  }
}
