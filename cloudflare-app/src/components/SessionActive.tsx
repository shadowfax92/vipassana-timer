import { wording } from '../host/wording'
import type { AudioProgress } from '../types'
import type { PartState } from '../lib/sessionPlan'
import { formatCountdown, formatDuration } from '../lib/time'
import { Icon } from './Icon'

const recoveryText = {
  resume: { message: 'Recording paused', action: 'Resume recording' },
  retry: { message: 'Waiting for audio…', action: 'Retry recording' },
}

interface SessionActiveProps {
  label: string
  timeRemaining: number
  progress: AudioProgress
  showProgressBar: boolean
  onSkip: () => void
  onStop: () => void
  outline?: { label: string; seconds: number; state: PartState }[]
}

/** Presentation only: progress, Skip and Stop still come from the existing engine. */
export function SessionActive({ label, timeRemaining, progress, showProgressBar, onSkip, onStop, outline }: SessionActiveProps) {
  const { recovery } = progress
  const displayTime = timeRemaining > 0 ? formatCountdown(timeRemaining)
    : progress.duration > 0 ? formatCountdown(Math.max(0, progress.duration - progress.current)) : '—'
  return <main className="session">
    <div className="session-center">
      <h2 className="phase-indicator">{label}</h2>
      <div className="time-display" role="timer" aria-label="Time remaining in this part">{displayTime}</div>
      <p className="supporting">Remaining in this part</p>
      {showProgressBar && progress.duration > 0 && <progress className="audio-progress" aria-label="Recording progress" max={progress.duration} value={progress.current} />}
      <p role="status" className="recording-status">{recovery && recoveryText[recovery.kind].message}</p>
      {recovery && <button className="primary-button recording-action" onClick={recovery.run}>
        {recoveryText[recovery.kind].action}
      </button>}
      <button className="quiet-button" onClick={onSkip}>{showProgressBar ? 'Skip recording' : 'Skip silent practice'}</button>
      {outline && <ol className="part-list session-parts" aria-label="Your session">
        {outline.map((part, index) => <li key={index} className={`part-${part.state}`} aria-current={part.state === 'current' ? 'step' : undefined}>
          <span className="part-number">{part.state === 'done' ? <Icon name="check" size={14} /> : index + 1}</span>
          <span className="part-label">{part.label}</span><span className="part-minutes">{formatDuration(part.seconds)}</span>
        </li>)}
      </ol>}
    </div>
    <div className="session-footer">
      <button className="secondary-button" onClick={onStop}>End session</button>
      <p className="screen-hint">{wording.screenHint}</p>
    </div>
  </main>
}
