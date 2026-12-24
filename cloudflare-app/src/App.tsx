import { useEffect, useLayoutEffect, useState } from 'react'
import './App.css'
import './host/presentation'
import { DoNotDisturb } from './host/DoNotDisturb'
import { setAppearance } from './host/preferences'
import type { SessionPlan } from './lib/sessionPlan'
import { outlineProgress } from './lib/sessionPlan'
import { usePreferences } from './hooks/usePreferences'
import { useSessionEngine } from './hooks/useSessionEngine'
import { Icon } from './components/Icon'
import { SessionSetup } from './components/SessionSetup'
import { SessionActive } from './components/SessionActive'
import { SessionComplete } from './components/SessionComplete'
import { SessionError } from './components/SessionError'
import { StartReminder } from './components/StartReminder'

function App() {
  const { preferences, updatePreferences } = usePreferences()
  const engine = useSessionEngine()
  const [pendingPlan, setPendingPlan] = useState<SessionPlan | null>(null)
  const { activePlan } = engine
  const [preparing, setPreparing] = useState(false)
  useEffect(() => {
    // Safari can carry a focus ring through scripted dialog focus after a tap.
    // Track input at the document boundary (including Tab from outside the app)
    // before focus moves. This changes only its presentation, never focus itself.
    const root = document.documentElement
    const pointer = () => { root.dataset.focusInput = 'pointer' }
    const keyboard = (event: KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey && !event.altKey) delete root.dataset.focusInput
    }
    document.addEventListener('pointerdown', pointer, true)
    document.addEventListener('keydown', keyboard, true)
    return () => {
      document.removeEventListener('pointerdown', pointer, true)
      document.removeEventListener('keydown', keyboard, true)
      delete root.dataset.focusInput
    }
  }, [])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = preferences.theme
    setAppearance(preferences.theme)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', preferences.theme === 'dark' ? '#1B1E20' : '#F1F2F2')
  }, [preferences.theme])
  const begin = async (plan: SessionPlan) => {
    // The engine owns audio, wake locks and timing. This local state only guards
    // the Start UI during its existing asynchronous preparation.
    setPreparing(true)
    try { await engine.startSession(plan) }
    finally { setPreparing(false) }
  }
  const start = (plan: SessionPlan) => {
    if (preferences.hideStartReminder) void begin(plan)
    else setPendingPlan(plan)
  }
  const status = preparing ? 'preparing' : engine.status
  return <div className="app">
    <header className="masthead">
      <img src="/buddha-study.png" width="42" height="48" alt="" />
      <h1>Daily Vipassana</h1>
      <p>In the tradition of S. N. Goenka</p>
      <DoNotDisturb inSession={status === 'active' || status === 'preparing'} />
      <button className="icon-button theme-toggle" aria-label={preferences.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        onClick={() => updatePreferences({ theme: preferences.theme === 'dark' ? 'light' : 'dark' })}>
        <Icon name={preferences.theme === 'dark' ? 'sun' : 'moon'} size={22} />
      </button>
    </header>
    {status === 'idle' && <SessionSetup preferences={preferences} onChange={updatePreferences} onStart={start} />}
    {status === 'preparing' && <main className="session"><div className="session-center"><p role="status">Preparing audio…</p></div></main>}
    {status === 'active' && <SessionActive label={engine.currentStep?.label ?? ''} timeRemaining={engine.timeRemaining}
      progress={engine.progress} showProgressBar={engine.currentStep?.type === 'audio'} onSkip={engine.skip} onStop={engine.stopSession}
      outline={activePlan?.outline && outlineProgress(activePlan, engine.currentStep?.id)} />}
    {status === 'complete' && <SessionComplete onNewSession={engine.stopSession} />}
    {status === 'error' && <SessionError message={engine.errorMessage} onDismiss={engine.stopSession} />}
    {pendingPlan && <StartReminder onClose={() => setPendingPlan(null)} onConfirm={hide => {
      // Only confirmation starts playback. Dismissing the popup neither consumes
      // sitting time nor saves the checkbox's unconfirmed draft value.
      updatePreferences({ hideStartReminder: hide })
      setPendingPlan(null)
      void begin(pendingPlan)
    }} />}
  </div>
}
export default App
