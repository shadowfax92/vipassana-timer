import { useId, useState } from 'react'
import { MAX_MINUTES, MIN_MINUTES } from '../lib/sessionPlan'
import { Dialog } from './Dialog'

export function MinutesDialog({ title, help, minutes: initial, onDone, onClose }: {
  title: string
  help: string
  minutes: number
  onDone: (minutes: number) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(String(initial))
  const helpId = useId()
  const minutes = Number(value)
  const valid = value !== '' && Number.isInteger(minutes) && minutes >= MIN_MINUTES && minutes <= MAX_MINUTES
  return <Dialog title={title} onClose={onClose}>
    <form className="dialog-form" onSubmit={event => { event.preventDefault(); if (valid) { onDone(minutes); onClose() } }}>
      <label className="duration-entry">Minutes
        <input autoFocus type="number" inputMode="numeric" min={MIN_MINUTES} max={MAX_MINUTES} step="1" required
          value={value} onChange={event => setValue(event.target.value)} aria-describedby={helpId} />
      </label>
      <p id={helpId} className="supporting">{help}</p>
      <button type="submit" className="primary-button" disabled={!valid}>Done</button>
    </form>
  </Dialog>
}
