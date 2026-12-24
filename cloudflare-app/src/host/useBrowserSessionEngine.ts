import { useState, useRef, useCallback, useEffect } from 'react'
import { MediaKeepAlive } from '../lib/MediaKeepAlive'
import { ReliableTimer } from '../lib/ReliableTimer'
import { ScreenWake } from '../lib/ScreenWake'
import type { SessionPlan } from '../lib/sessionPlan'
import type { SessionStep, SessionStatus, AudioProgress } from '../types'

const EMPTY_PROGRESS: AudioProgress = { current: 0, duration: 0, recovery: null }

/** Owns session order. Each step can finish only while its own execution is current. */
export function useBrowserSessionEngine() {
  const [activePlan, setActivePlan] = useState<SessionPlan>()
  const [status, setStatus] = useState<SessionStatus>('idle')
  const [currentStep, setCurrentStep] = useState<SessionStep | null>(null)
  const [timeRemaining, setTimeRemaining] = useState(0)
  const [progress, setProgress] = useState<AudioProgress>(EMPTY_PROGRESS)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const stepsRef = useRef<SessionStep[]>([])
  const indexRef = useRef(0)
  const statusRef = useRef<SessionStatus>('idle')

  const keepAliveRef = useRef<MediaKeepAlive | null>(null)
  const stepRef = useRef<AbortController | null>(null)
  const screenWakeRef = useRef<ScreenWake | null>(null)
  const primedAudioRef = useRef<HTMLAudioElement | null>(null)

  // Refs for mutually-recursive functions (breaks useCallback circular dep)
  const executeStepRef = useRef<(step: SessionStep) => void>(() => {})
  const advanceToNextRef = useRef<() => void>(() => {})

  // Sync wrapper: always update ref AND React state together
  const setStatusSync = useCallback((s: SessionStatus) => {
    statusRef.current = s
    setStatus(s)
  }, [])

  // The session owns the shared audio and wake lock. Each step owns its timer.
  useEffect(() => {
    keepAliveRef.current = new MediaKeepAlive()

    primedAudioRef.current = new Audio()
    primedAudioRef.current.setAttribute('playsinline', 'true')

    screenWakeRef.current = new ScreenWake()

    return () => {
      stepRef.current?.abort()
      keepAliveRef.current?.stop()
      screenWakeRef.current?.destroy()
    }
  }, [])

  const clearStep = useCallback(() => {
    // Invalidate before touching the shared audio. Loading a different source
    // can reject a pending play even while the next step is already active.
    stepRef.current?.abort()
    stepRef.current = null
    setProgress(EMPTY_PROGRESS)
    setTimeRemaining(0)
  }, [])

  const teardownInfra = useCallback(() => {
    clearStep()
    keepAliveRef.current?.stop()
    screenWakeRef.current?.disable()
  }, [clearStep])

  const skip = useCallback(() => {
    if (statusRef.current !== 'active') return
    clearStep()
    keepAliveRef.current?.stopPlayback()
    advanceToNextRef.current()
  }, [clearStep])

  const handleError = useCallback((err: unknown) => {
    console.error('[SessionEngine] Fatal error:', err)
    teardownInfra()
    setStatusSync('error')
    setErrorMessage(err instanceof Error ? err.message : 'An unexpected error occurred')

    try {
      const errorAudio = new Audio('/audio/gong.mp3')
      errorAudio.play().catch(() => {})
    } catch {
      // best effort
    }
  }, [teardownInfra, setStatusSync])

  // Keep refs wired to latest versions
  useEffect(() => {
    const devMode = import.meta.env.VITE_DEV_MODE === 'true'
    const devSeconds = parseInt(import.meta.env.VITE_DEV_MEDITATION_SECONDS || '30', 10)

    executeStepRef.current = (step: SessionStep) => {
      clearStep()
      const execution = new AbortController()
      stepRef.current = execution
      const { signal } = execution
      const current = () => !signal.aborted && statusRef.current === 'active'
      setCurrentStep(step)

      if (step.type === 'timer') {
        // ReliableTimer defers completion to another task. Bind even that
        // queued callback to this step so a simultaneous Skip cannot advance twice.
        const timer = new ReliableTimer({
          onTick: remaining => { if (current()) setTimeRemaining(remaining) },
          onComplete: () => { if (current()) advanceToNextRef.current() },
        })
        signal.addEventListener('abort', () => timer.destroy())
        timer.start(devMode ? step.durationSeconds! / 60 : step.durationSeconds!)
        return
      }

      if (step.audioSrc) {
        keepAliveRef.current?.swapAndPlay(step.audioSrc, {
          fadeInSeconds: step.fadeInSeconds,
          onProgress: value => { if (current()) setProgress(value) },
        }).then(result => {
          if (current() && result === 'ended') advanceToNextRef.current()
        }, err => {
          if (current()) handleError(err)
        })

        if (devMode) {
          const timeout = window.setTimeout(() => { if (current()) skip() }, devSeconds * 1000)
          signal.addEventListener('abort', () => clearTimeout(timeout))
        }
      }
    }

    advanceToNextRef.current = () => {
      const steps = stepsRef.current
      const idx = indexRef.current

      if (idx >= steps.length - 1) {
        teardownInfra()
        setStatusSync('complete')
        setCurrentStep(null)
      } else {
        indexRef.current = idx + 1
        executeStepRef.current(steps[idx + 1])
      }
    }
  }, [clearStep, handleError, skip, teardownInfra, setStatusSync])

  const startSession = useCallback(async (plan: SessionPlan) => {
    const { steps } = plan
    if (steps.length === 0) return

    setActivePlan(plan)
    stepsRef.current = steps
    indexRef.current = 0

    try {
      await keepAliveRef.current?.start()
      if (primedAudioRef.current) {
        await keepAliveRef.current?.primeForSwap(primedAudioRef.current)
      }
      await screenWakeRef.current?.enable()

      setStatusSync('active')
      setErrorMessage(null)
      executeStepRef.current(steps[0])
    } catch (err) {
      handleError(err)
    }
  }, [handleError, setStatusSync])

  const stopSession = useCallback(() => {
    teardownInfra()
    setStatusSync('idle')
    setCurrentStep(null)
    setErrorMessage(null)
  }, [teardownInfra, setStatusSync])

  return {
    activePlan,
    startSession,
    stopSession,
    skip,
    status,
    currentStep,
    timeRemaining,
    progress,
    errorMessage,
  }
}
